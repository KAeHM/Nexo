const stage = (id, name, bucket, instruction, start = false) => ({
  id,
  name,
  bucket,
  instruction,
  start,
});
const development = [
  stage(
    "backlog",
    "Backlog",
    "backlog",
    "Refinar o pedido e registrar critérios de aceite.",
  ),
  stage(
    "design",
    "In Design",
    "active",
    "Planejar e implementar na worktree do card. Registrar os testes e como abrir a prévia.",
    true,
  ),
  stage(
    "review",
    "Revisão local",
    "review",
    "Conferir a prévia e anotar ajustes na conversa deste card.",
  ),
  stage(
    "validated",
    "Validado",
    "active",
    "Preparar a PR e registrar os checks da revisão validada.",
  ),
  stage(
    "qa",
    "QA",
    "review",
    "Verificar o caso de uso e suas bordas na candidata de QA.",
  ),
  stage(
    "release",
    "Produção solicitada",
    "review",
    "Conferir a aprovação e acompanhar a release desta revisão.",
  ),
  stage(
    "done",
    "Em produção",
    "done",
    "Registrar a versão confirmada em produção.",
  ),
];
const general = [
  stage(
    "backlog",
    "Backlog",
    "backlog",
    "Entender o pedido e definir o resultado esperado.",
  ),
  stage(
    "active",
    "Em andamento",
    "active",
    "Trabalhar no objetivo do card e registrar os avanços.",
    true,
  ),
  stage(
    "review",
    "Em revisão",
    "review",
    "Conferir o resultado e os critérios de aceite.",
  ),
  stage("done", "Concluído", "done", "Registrar a entrega e a evidência."),
];
const investigation = [
  stage(
    "triage",
    "Triagem",
    "backlog",
    "Identificar solicitante, ambiente e sinais observados.",
  ),
  stage(
    "diagnosis",
    "Investigando",
    "active",
    "Consultar evidências em modo de leitura e registrar hipóteses.",
    true,
  ),
  stage(
    "feedback",
    "Aguardando retorno",
    "review",
    "Apresentar a conclusão e aguardar a resposta do solicitante.",
  ),
  stage(
    "done",
    "Resolvido",
    "done",
    "Registrar o diagnóstico final e o retorno.",
  ),
];
function seeds() {
  const created = Date.now();
  const project = { id: "demo", name: "Projeto de exemplo", prefix: "DEMO", color: "purple", icon: "layers", folder: "", notes: "Use este projeto para experimentar o board." };
  const group = { id: "demo-dev", project: project.id, name: "Desenvolvimento", notes: "", mode: "worktree", stages: development };
  const card = { id: "DEMO-001", group: group.id, stage: "backlog", title: "Organizar a primeira entrega", body: "Descreva o resultado que você quer alcançar.", priority: "Média", tag: "", accept: "", demo: true, created, updated: created, thread: "", job: "", worktree: "", branch: "", messages: [] };
  return { projects: [project], groups: [group], cards: [card] };
}
module.exports = { seeds, templates: { development, investigation, general } };
