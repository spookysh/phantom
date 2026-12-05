import { twMerge } from "tailwind-merge"

export function cn(...inputs: ReadonlyArray<string | false | null | undefined>): string {
  return twMerge(inputs.filter((x): x is string => typeof x === "string" && x.length > 0).join(" "))
}
