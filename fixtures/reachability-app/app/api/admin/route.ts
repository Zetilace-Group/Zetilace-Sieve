import { readSecret } from "server-vault";

export async function POST(request: Request): Promise<Response> {
  const token = new URL(request.url).searchParams.get("token") ?? "";
  return Response.json({ secret: readSecret(token) });
}
