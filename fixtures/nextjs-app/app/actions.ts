"use server";

import { z } from "zod";

const subscribeSchema = z.object({
  email: z.string().email(),
});

export async function subscribe(formData: FormData): Promise<void> {
  const parsed = subscribeSchema.safeParse({ email: formData.get("email") });
  if (!parsed.success) {
    return;
  }
}
