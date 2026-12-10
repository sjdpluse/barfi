type BarfiMediaEnv = {
  PAKAT_MEDIA: {
    get(key: string): Promise<{
      body: ReadableStream<Uint8Array>;
      size?: number;
      etag?: string;
    } | null>;
  };
};

type MediaContext = {
  request: Request;
  env: BarfiMediaEnv;
  params: { id?: string };
};

const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

export async function onRequestGet(context: MediaContext): Promise<Response> {
  const id = context.params.id || "";
  if (!UUID_PATTERN.test(id)) {
    return new Response("Not found", { status: 404 });
  }

  const object = await context.env.PAKAT_MEDIA.get("barfi/" + id + ".jpg");
  if (!object) return new Response("Not found", { status: 404 });

  const headers = new Headers({
    "Content-Type": "image/jpeg",
    "Cache-Control": "public, max-age=3600, stale-while-revalidate=86400",
    "X-Content-Type-Options": "nosniff"
  });
  if (object.etag) headers.set("ETag", object.etag);
  if (object.size !== undefined) headers.set("Content-Length", String(object.size));

  return new Response(object.body, { status: 200, headers });
}
