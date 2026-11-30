export interface LearningPlanInput {
  skill: string;
  level: string;
  goal: string;
  deadlineDays: number;
  hoursPerWeek: number;
}

export interface LearningMilestone {
  week: number;
  title: string;
  outcome: string;
  hours: number;
  tasks: string[];
}

export interface LearningPlan {
  skill: string;
  goal: string;
  weeks: number;
  milestones: LearningMilestone[];
}

const foundations: Record<string, string> = {
  beginner: "Освоить основы",
  intermediate: "Закрепить базу на практике",
  advanced: "Разобрать продвинутые подходы",
};

export function buildLearningPlan(input: LearningPlanInput): LearningPlan {
  if (!Number.isInteger(input.deadlineDays) || input.deadlineDays < 7 || input.deadlineDays > 90) {
    throw new Error("deadlineDays must be between 7 and 90");
  }
  if (!Number.isInteger(input.hoursPerWeek) || input.hoursPerWeek < 1 || input.hoursPerWeek > 12) {
    throw new Error("hoursPerWeek must be between 1 and 12");
  }
  const weeks = Math.ceil(input.deadlineDays / 7);
  const foundation = foundations[input.level] ?? "Изучить ключевые концепции";
  const milestones = Array.from({ length: weeks }, (_, index) => {
    const week = index + 1;
    const title = week === 1
      ? foundation
      : week === weeks
        ? "Собрать итоговый проект"
        : `Применить ${input.skill} на практике · этап ${week - 1}`;
    return {
      week,
      title,
      outcome: week === weeks
        ? `Результат для цели: ${input.goal}`
        : `Проверяемый прогресс по навыку ${input.skill}`,
      hours: Math.min(input.hoursPerWeek, 2 + (week % 3)),
      tasks: [
        `Разобрать один ключевой материал по теме «${input.skill}»`,
        "Выполнить практическое задание и записать выводы",
      ],
    } satisfies LearningMilestone;
  });
  return { skill: input.skill, goal: input.goal, weeks, milestones };
}
