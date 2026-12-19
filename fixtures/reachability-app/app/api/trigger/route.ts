import * as dynVuln from "dyn-vuln";

export async function POST(request: Request): Promise<Response> {
  const action = new URL(request.url).searchParams.get("action") ?? "runDynamic";
  const handlers = dynVuln as unknown as Record<string, (value: string) => string>;
  const result = handlers[action]("payload");
  return Response.json({ result });
}
