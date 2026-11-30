import { describe, expect, it } from "vitest";
import { buildLearningPlan } from "../src/learning-plan.js";

describe("buildLearningPlan", () => {
  it("splits the deadline into weekly milestones with a cap on weekly effort", () => {
    const plan = buildLearningPlan({
      skill: "SQL",
      level: "beginner",
      goal: "Prepare a portfolio project",
      deadlineDays: 28,
      hoursPerWeek: 5,
    });

    expect(plan.milestones).toHaveLength(4);
    expect(plan.milestones[0].title).toContain("основ");
    expect(plan.milestones.every((milestone) => milestone.hours <= 5)).toBe(true);
    expect(plan.goal).toBe("Prepare a portfolio project");
  });

  it("rejects impossible study constraints instead of silently creating empty weeks", () => {
    expect(() => buildLearningPlan({
      skill: "SQL", level: "beginner", goal: "Learn SQL", deadlineDays: 2, hoursPerWeek: 5,
    })).toThrow("deadlineDays must be between 7 and 90");
  });
});
