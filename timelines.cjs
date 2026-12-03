// Stage observations are stored with the event so later workflow edits do not alter history.
const motionEvents = `SELECT seq, at, card, text, motion FROM events
  WHERE card <> '' AND (motion IS NOT NULL OR (kind = 'event'
  AND (text = 'Tarefa criada.' OR text LIKE 'Movida para %.'))) ORDER BY seq`;

function readTimelines(db, cards, groups, migrate = false) {
  const rowsByCard = Map.groupBy(
    db.prepare(motionEvents).all(),
    (row) => row.card,
  );
  const groupById = new Map(groups.map((group) => [group.id, group]));
  const save = migrate && db.prepare("UPDATE events SET motion=? WHERE seq=?");
  const result = {};
  for (const c of cards) {
    const g = groupById.get(c.group);
    const rows = rowsByCard.get(c.id) || [];
    const moved = rows.some((row) => row.text.startsWith("Movida para "));
    let previous = null,
      started = null,
      entered = null,
      lastStage = null;
    const finishes = [];
    for (const row of rows) {
      let point;
      if (row.motion) point = JSON.parse(row.motion);
      else {
        // Old creation events omitted the initial stage. Only resolve it if it was never moved.
        let stage;
        if (!g.updated || g.updated <= row.at) {
          if (row.text === "Tarefa criada." && !moved)
            stage = g.stages.find((s) => s.id === c.stage);
          else if (row.text.startsWith("Movida para ")) {
            const matching = g.stages.filter(
              (s) => "Movida para " + s.name + "." === row.text,
            );
            if (matching.length === 1) stage = matching[0];
          }
        }
        point = { stage: stage?.id ?? null, bucket: stage?.bucket ?? null };
        if (save) save.run(JSON.stringify(point), row.seq);
      }
      if (point.reclassified || !point.bucket) {
        started = null;
      } else {
        if (point.bucket === "active" && started === null) started = row.at;
        if (point.bucket === "done" && previous !== "done") {
          finishes.push({
            at: row.at,
            duration:
              started !== null && row.at >= started ? row.at - started : null,
          });
          started = null;
        }
      }
      if (lastStage !== point.stage) entered = row.at;
      previous = point.bucket;
      lastStage = point.stage;
    }
    result[c.id] = {
      entered: lastStage === c.stage ? entered : null,
      finishes,
    };
  }
  return result;
}

module.exports = { readTimelines };
