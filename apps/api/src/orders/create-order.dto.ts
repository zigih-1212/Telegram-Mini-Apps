import { Transform } from "class-transformer";
import {
  IsIn,
  IsInt,
  IsString,
  Max,
  Min,
  Validate,
  ValidatorConstraint,
  type ValidatorConstraintInterface,
} from "class-validator";
import {
  DEADLINE_DAYS_MAX,
  DEADLINE_DAYS_MIN,
  DEFAULT_DEADLINE_DAYS,
  DEFAULT_HOURS_PER_WEEK,
  DEFAULT_ORDER_LEVEL,
  GOAL_MAX_LENGTH,
  GOAL_MIN_LENGTH,
  HOURS_PER_WEEK_MAX,
  HOURS_PER_WEEK_MIN,
  normalizeGoal,
  normalizeSkill,
  ORDER_LEVELS,
  SKILL_MAX_LENGTH,
  SKILL_MIN_LENGTH,
} from "@skillforge/domain";

@ValidatorConstraint({ name: "orderSkill", async: false })
class OrderSkillConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return normalizeSkill(value) !== null;
  }

  defaultMessage(): string {
    return `Поле skill: укажите профессию или навык (${SKILL_MIN_LENGTH}–${SKILL_MAX_LENGTH} символов, осмысленный текст)`;
  }
}

@ValidatorConstraint({ name: "orderGoal", async: false })
class OrderGoalConstraint implements ValidatorConstraintInterface {
  validate(value: unknown): boolean {
    return normalizeGoal(value) !== null;
  }

  defaultMessage(): string {
    return `Поле goal: опишите конкретный результат (${GOAL_MIN_LENGTH}–${GOAL_MAX_LENGTH} символов, минимум два слова, без мусора)`;
  }
}

const trimAndNormalizeSkill = ({ value }: { value: unknown }): unknown =>
  normalizeSkill(value) ?? value;
const trimAndNormalizeGoal = ({ value }: { value: unknown }): unknown =>
  normalizeGoal(value) ?? value;

export class CreateOrderDto {
  @Transform(trimAndNormalizeSkill)
  @IsString()
  @Validate(OrderSkillConstraint)
  skill!: string;

  @Transform(({ value }: { value: unknown }): unknown =>
    typeof value === "string" ? value.trim().toLowerCase() : value)
  @IsIn([...ORDER_LEVELS])
  level: string = DEFAULT_ORDER_LEVEL;

  @Transform(trimAndNormalizeGoal)
  @IsString()
  @Validate(OrderGoalConstraint)
  goal!: string;

  @IsInt() @Min(DEADLINE_DAYS_MIN) @Max(DEADLINE_DAYS_MAX)
  deadlineDays: number = DEFAULT_DEADLINE_DAYS;

  @IsInt() @Min(HOURS_PER_WEEK_MIN) @Max(HOURS_PER_WEEK_MAX)
  hoursPerWeek: number = DEFAULT_HOURS_PER_WEEK;
}
