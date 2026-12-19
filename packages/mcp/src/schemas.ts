import { z } from "zod";

export const TOOL_NAMES = [
  "sieve_scan",
  "sieve_trace",
  "sieve_unused",
  "sieve_reachability",
  "sieve_impact",
] as const;

export type SieveToolName = (typeof TOOL_NAMES)[number];

export function isSieveToolName(value: string): value is SieveToolName {
  return (TOOL_NAMES as readonly string[]).includes(value);
}

const relativePathSchema = z
  .string()
  .min(1)
  .max(1024)
  .refine((value) => !value.includes("\u0000"), "Path must not contain NUL bytes")
  .refine((value) => !value.split(/[\\/]+/).includes(".."), "Path traversal is not allowed");

const packageNameSchema = z
  .string()
  .min(1)
  .max(214)
  .regex(/^(?:@[A-Za-z0-9][A-Za-z0-9._-]*\/)?[A-Za-z0-9][A-Za-z0-9._-]*$/, "Invalid package name");

const adapterSchema = z.enum(["auto", "node", "react", "next", "expo"]);

export const READ_ONLY_ANNOTATIONS = {
  readOnlyHint: true,
  destructiveHint: false,
  idempotentHint: true,
  openWorldHint: false,
} as const;

export const scanInputSchema = z
  .object({
    path: relativePathSchema.default("."),
    adapter: adapterSchema.default("auto"),
    offline: z.boolean().default(true),
    cacheDir: relativePathSchema.optional(),
  })
  .strict();

export const traceInputSchema = z
  .object({
    packageName: packageNameSchema,
    path: relativePathSchema.default("."),
    workspace: z.string().min(1).max(1024).optional(),
    maxPaths: z.number().int().min(1).max(1000).default(5),
  })
  .strict();

export const unusedInputSchema = z
  .object({
    path: relativePathSchema.default("."),
    includeDev: z.boolean().default(false),
  })
  .strict();

export const reachabilityInputSchema = z
  .object({
    path: relativePathSchema.default("."),
    advisory: z.string().min(1).max(256).optional(),
    cacheDir: relativePathSchema.default(".sieve"),
    adapter: adapterSchema.default("auto"),
    offline: z.boolean().default(true),
  })
  .strict();

export const impactInputSchema = z
  .object({
    packageName: packageNameSchema,
    from: relativePathSchema,
    to: relativePathSchema,
    path: relativePathSchema.default("."),
    adapter: adapterSchema.default("auto"),
    offline: z.boolean().default(true),
  })
  .strict();

export type ScanInput = z.infer<typeof scanInputSchema>;
export type TraceInput = z.infer<typeof traceInputSchema>;
export type UnusedInput = z.infer<typeof unusedInputSchema>;
export type ReachabilityInput = z.infer<typeof reachabilityInputSchema>;
export type ImpactInput = z.infer<typeof impactInputSchema>;
