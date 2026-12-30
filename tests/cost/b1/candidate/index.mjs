import { openProject } from "agentkernel-scheduler/project";

export function open(file, options) {
  const project = openProject(file, {
    ...options,
    context(state) {
      const live = options.context(state);
      if (live.admission !== "kernel" || state.tasks.some(t => !live.eligible.includes(t.id))) {
        throw new Error("This project requires full task admission");
      }
      return live;
    },
    acceptAnswer(task, answer) {
      const { artifact } = JSON.parse(answer.body);
      return Boolean(artifact) && artifact === JSON.parse(task.input).artifact;
    },
  });
  return {
    ...project,
    send(actor, id, fact) {
      if (fact.kind === "retry" && fact.at !== undefined) {
        const { at, ...retry } = fact;
        return project.send(actor, id, { ...retry, notBeforeMs: at });
      }
      return project.send(actor, id, fact);
    },
  };
}
