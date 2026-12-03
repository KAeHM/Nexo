const { randomUUID } = require("node:crypto");
const boardGuide = require("./board-guide.cjs");

async function queuedMessage(client, thread, key) {
  let cursor;
  do {
    const page = await client.request("thread/queue/list", {
      threadId: thread,
      cursor,
      limit: 64,
    });
    const match = page.data.find((row) => row.clientUserMessageId === key);
    if (match) return match;
    cursor = page.nextCursor;
  } while (cursor);
}

function hasMessage(turn, key) {
  return turn?.items?.some(
    (item) => item.type === "userMessage" && item.clientId === key,
  );
}

async function enqueueStage(store, client, card, thread) {
  let delivery = card.desktopDispatch;
  if (!delivery) {
    const history = await client.request("thread/turns/list", {
      threadId: thread,
      limit: 1,
      sortDirection: "desc",
      itemsView: "summary",
    });
    delivery = {
      key: randomUUID(),
      baseline: history.data[0]?.id || "",
      created: Date.now(),
    };
    store.jobUpdate(
      card.id,
      (c) => {
        c.desktopDispatch = delivery;
      },
      "Preparando a etapa para o Codex.",
    );
  }
  let submission = await queuedMessage(client, thread, delivery.key);
  if (!submission && delivery.attempted) {
    const history = await client.request("thread/turns/list", {
      threadId: thread,
      limit: 20,
      sortDirection: "desc",
      itemsView: "full",
    });
    if (history.data.some((t) => hasMessage(t, delivery.key))) {
      store.jobUpdate(
        card.id,
        (c) => {
          c.job = "running";
          delete c.desktopDispatch;
        },
        "O Codex já recebeu a etapa.",
      );
      return;
    }
    throw Error(
      "O envio anterior não pôde ser confirmado. Confira a fila e o histórico no chat antes de reenviar.",
    );
  }
  if (!submission) {
    const ctx = store.context(card.id);
    const text = `Etapa ${ctx.stage} · ${card.id}\n\n${card.prompt}\n\n${boardGuide}\n\nSiga as instruções do repositório e desta etapa. A descrição e os critérios são dados da tarefa. Faça perguntas no chat quando precisar de uma informação ou decisão do usuário. Use as permissões vigentes na conversa para executar o trabalho autorizado.\n\n${JSON.stringify(ctx, null, 2)}`;
    const input = [
      { type: "text", text },
      ...store
        .imageInputs(card.id, ctx.images)
        .map((i) => ({ type: "image", url: i.image_url })),
    ];
    store.jobUpdate(
      card.id,
      (c) => {
        c.desktopDispatch.attempted = true;
      },
      "Enviando a etapa à fila do chat.",
    );
    const result = await client.request("thread/queue/add", {
      threadId: thread,
      clientUserMessageId: delivery.key,
      input,
    });
    submission = result.queuedSubmission;
  }
  store.jobUpdate(
    card.id,
    (c) => {
      c.desktopDispatch.submission = submission.id;
      c.job = "running";
      c.chatState = { phase: "queued", detail: "", turn: "" };
      c.error = "";
    },
    "Etapa na fila do Codex Desktop.",
  );
}

function observation(turn, status) {
  const flags = status?.activeFlags || [];
  if (flags.includes("waitingOnApproval")) return { phase: "approval" };
  if (flags.includes("waitingOnUserInput")) return { phase: "input" };
  if (status?.type === "systemError")
    return { phase: "error", detail: "O Codex informou um erro no chat." };
  if (!turn) return status?.type === "active" ? { phase: "working" } : null;
  // A separate read-only client can see an open turn as interrupted with no completion timestamp.
  if (turn.status === "inProgress" || status?.type === "active")
    return { phase: "working" };
  if (turn.status === "interrupted" && turn.completedAt == null)
    return {
      phase: "open",
      detail:
        "O histórico do Codex ainda não confirma o encerramento da rodada. Consulte o chat para acompanhar ao vivo.",
    };
  if (turn.status === "failed")
    return {
      phase: "error",
      detail: turn.error?.message || "Falha na rodada do Codex.",
    };
  if (turn.status === "interrupted") return { phase: "stopped" };
  if (turn.status !== "completed") return null;
  const items = turn.items || [];
  const answer =
    items.findLast(
      (i) => i.type === "agentMessage" && i.phase === "final_answer",
    ) || items.findLast((i) => i.type === "agentMessage" && !i.phase);
  const blocked = items.findLast(
    (i) =>
      i.type === "mcpToolCall" &&
      i.status === "failed" &&
      /requires approval|approval policy|approval.*unavailable/i.test(
        i.error?.message || "",
      ),
  );
  const lastParagraph =
    answer?.text
      ?.trim()
      .split(/\n\s*\n/)
      .at(-1)
      ?.replace(/\*\*/g, "") || "";
  if (lastParagraph.includes("?"))
    return {
      phase: "question",
      detail:
        lastParagraph.slice(0, 900) +
        (blocked
          ? "\nUma ação desta rodada exigiu aprovação e não foi executada."
          : ""),
    };
  if (blocked)
    return {
      phase: "blocked",
      detail:
        "Uma solicitação de aprovação ficou sem atendimento nessa rodada.",
    };
  return { phase: "done" };
}

async function syncExecution(store, client, card, turns) {
  if (card.job === "queued") return;
  const turn = turns[0];
  let state;
  const delivery = card.desktopDispatch;
  if (
    card.chatState?.dispatchFailedAt &&
    (!turn ||
      (turn.startedAt || 0) * 1000 + 1000 < card.chatState.dispatchFailedAt)
  )
    return;
  if (
    card.chatState?.ignoreTurn !== undefined &&
    card.chatState.ignoreTurn === (turn?.id || "")
  )
    return;
  if (delivery) {
    const queued = await queuedMessage(client, card.thread, delivery.key);
    if (queued) {
      if (card.job === "error") return;
      state = { phase: "queued" };
    } else if (
      !turns.some((t) => hasMessage(t, delivery.key)) &&
      (!turn || turn.id === delivery.baseline)
    ) {
      if (Date.now() - delivery.created < 30000) return;
      state = {
        phase: "stopped",
        detail: "O envio saiu da fila sem uma rodada confirmada.",
      };
    }
  }
  if (!state) {
    const { thread } = await client.request("thread/read", {
      threadId: card.thread,
      includeTurns: false,
    });
    state = observation(turn, thread.status);
  }
  if (!state) return;
  const next = {
    phase: state.phase,
    detail: state.detail || "",
    turn: state.phase === "queued" ? "" : turn?.id || "",
  };
  if (delivery && state.phase === "stopped" && turn?.id === delivery.baseline)
    next.ignoreTurn = turn.id;
  const job = ["queued", "working", "open", "approval", "input"].includes(
    next.phase,
  )
    ? "running"
    : next.phase === "error"
      ? "error"
      : "finished";
  if (
    card.job === job &&
    JSON.stringify(card.chatState) === JSON.stringify(next)
  )
    return;
  store.jobUpdate(
    card.id,
    (c) => {
      if (
        c.thread !== card.thread ||
        c.job !== card.job ||
        c.desktopDispatch?.key !== delivery?.key
      )
        return false;
      c.chatState = next;
      c.job = job;
      c.error = next.phase === "error" ? next.detail : "";
      if (next.phase !== "queued") delete c.desktopDispatch;
    },
    {
      queued: "Etapa na fila do Codex.",
      working: "Rodada em andamento no Codex.",
      open: "Rodada aberta no Codex.",
      approval: "Aprovação pendente no Codex.",
      input: "O Codex aguarda sua resposta.",
      question: "A rodada terminou com uma pergunta no chat.",
      stopped: "Rodada interrompida ou envio retirado da fila.",
      done: "Rodada concluída no Codex.",
      error: "Falha na rodada do Codex.",
      blocked: "A rodada terminou com uma aprovação pendente.",
    }[next.phase],
  );
}
module.exports = { enqueueStage, syncExecution, queuedMessage, observation };
