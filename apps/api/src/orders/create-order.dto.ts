import { IsIn, IsInt, IsString, Length, Max, Min } from "class-validator";

export class CreateOrderDto {
  @IsString() @Length(2, 48) skill!: string;
  @IsString() @IsIn(["beginner", "intermediate", "advanced"]) level!: string;
  @IsString() @Length(8, 180) goal!: string;
  @IsInt() @Min(7) @Max(90) deadlineDays!: number;
  @IsInt() @Min(1) @Max(12) hoursPerWeek!: number;
}
