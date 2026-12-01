// Optional Cloudflare Pages Function: AI coaching commentary through a Workers AI binding named "AI".
// The game never depends on it; the rule engine stays authoritative.
interface Env { AI?: { run(model: string, input: unknown): Promise<{ response?: string }> } }
export async function onRequestPost({ request, env }: { request: Request; env: Env }): Promise<Response> {
  if (!env.AI) return Response.json({ error: 'AI binding not configured' }, { status: 503 });
  const origin = request.headers.get('origin');
  if (origin && new URL(origin).host !== new URL(request.url).host) return Response.json({ error: 'forbidden' }, { status: 403 });
  const body = await request.text();
  if (body.length > 3000) return Response.json({ error: 'too large' }, { status: 413 });
  try {
    const out = await env.AI.run('@cf/meta/llama-3.1-8b-instruct', {
      max_tokens: 220,
      messages: [
        { role: 'system', content: 'You coach football referees. The JSON gives the facts and the correct ruling from a rule engine. Never contradict it, never change facts, never invent Laws. In under 100 words, say what to watch for next time.' },
        { role: 'user', content: body },
      ],
    });
    return Response.json({ text: out.response ?? '' });
  } catch { return Response.json({ error: 'AI unavailable' }, { status: 502 }); }
}
