type BarfiR2Bucket = {
  put(
    key: string,
    value: ArrayBuffer,
    options?: {
      httpMetadata?: { contentType?: string; cacheControl?: string };
      customMetadata?: Record<string, string>;
    }
  ): Promise<unknown>;
  get(key: string): Promise<{
    body: ReadableStream<Uint8Array>;
    size?: number;
    etag?: string;
  } | null>;
  delete(key: string): Promise<void>;
};

type BarfiEnv = {
  PAKAT_MEDIA: BarfiR2Bucket;
  SUPABASE_URL?: string;
  SUPABASE_SERVICE_ROLE_KEY?: string;
  TELEGRAM_BOT_TOKEN?: string;
  TELEGRAM_CHAT_ID?: string;
};

type PagesContext = {
  request: Request;
  env: BarfiEnv;
};

const MAX_PHOTO_BYTES = 3 * 1024 * 1024;
const UUID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function json(data: Record<string, unknown>, status = 200): Response {
  return new Response(JSON.stringify(data), {
    status,
    headers: {
      "Content-Type": "application/json; charset=utf-8",
      "Cache-Control": "no-store",
      "X-Content-Type-Options": "nosniff"
    }
  });
}

function cleanName(value: FormDataEntryValue | null, required: boolean): string {
  if (typeof value !== "string") return "";
  const cleaned = value.normalize("NFC").replace(/[\u0000-\u001f\u007f]/g, "").replace(/\s+/g, " ").trim().slice(0, 32);
  return required ? cleaned : cleaned;
}

function serviceHeaders(env: BarfiEnv, additional?: Record<string, string>): Headers {
  const key = env.SUPABASE_SERVICE_ROLE_KEY || "";
  return new Headers({
    apikey: key,
    Authorization: "Bearer " + key,
    ...additional
  });
}

function supabaseReady(env: BarfiEnv): boolean {
  return Boolean(env.SUPABASE_URL && env.SUPABASE_SERVICE_ROLE_KEY);
}

async function updateNotification(
  env: BarfiEnv,
  id: string,
  values: Record<string, unknown>
): Promise<void> {
  const url = env.SUPABASE_URL!.replace(/\/+$/, "") +
    "/rest/v1/barfi_invites?id=eq." + encodeURIComponent(id);

  await fetch(url, {
    method: "PATCH",
    headers: serviceHeaders(env, {
      "Content-Type": "application/json",
      Prefer: "return=minimal"
    }),
    body: JSON.stringify(values)
  });
}

async function notifyTelegram(
  env: BarfiEnv,
  photoBuffer: ArrayBuffer,
  recipientName: string,
  senderName: string,
  shareUrl: string
): Promise<{ status: "sent" | "pending" | "failed"; messageId?: number; error?: string }> {
  const token = env.TELEGRAM_BOT_TOKEN;
  const chatId = env.TELEGRAM_CHAT_ID;

  // The bot credential is provided only through a Cloudflare secret, never source code.
  if (!token || !chatId) return { status: "pending" };

  const form = new FormData();
  form.set("chat_id", chatId);
  form.set("photo", new Blob([photoBuffer], { type: "image/jpeg" }), "barfi-photo.jpg");
  form.set(
    "caption",
    "❄️ درخواست برفی جدید\n" +
      "👤 گیرنده: " + recipientName + "\n" +
      "✍️ فرستنده: " + (senderName || "ثبت نشده") + "\n" +
      "🔗 لینک برفی: " + shareUrl
  );

  try {
    const response = await fetch("https://api.telegram.org/bot" + token + "/sendPhoto", {
      method: "POST",
      body: form
    });
    const payload = await response.json() as {
      ok?: boolean;
      result?: { message_id?: number };
    };

    if (!response.ok || !payload.ok) {
      return { status: "failed", error: "Telegram sendPhoto failed (HTTP " + response.status + ")" };
    }
    return { status: "sent", messageId: payload.result?.message_id };
  } catch {
    return { status: "failed", error: "Telegram network request failed" };
  }
}

export async function onRequestPost(context: PagesContext): Promise<Response> {
  const { request, env } = context;

  const origin = request.headers.get("Origin");
  if (origin && origin !== new URL(request.url).origin) {
    return json({ error: "origin_not_allowed" }, 403);
  }

  if (!env.PAKAT_MEDIA) return json({ error: "media_storage_not_configured" }, 503);
  if (!supabaseReady(env)) return json({ error: "database_secret_not_configured" }, 503);

  const contentLength = Number(request.headers.get("Content-Length") || 0);
  if (contentLength > MAX_PHOTO_BYTES + 64 * 1024) {
    return json({ error: "photo_too_large", maxBytes: MAX_PHOTO_BYTES }, 413);
  }

  let form: FormData;
  try {
    form = await request.formData();
  } catch {
    return json({ error: "invalid_form_data" }, 400);
  }

  const recipientName = cleanName(form.get("recipientName"), true);
  const senderName = cleanName(form.get("senderName"), false);
  const photo = form.get("photo");

  if (!recipientName) return json({ error: "recipient_name_required" }, 400);
  if (!(photo instanceof File)) return json({ error: "photo_required" }, 400);
  if (photo.size < 1 || photo.size > MAX_PHOTO_BYTES) {
    return json({ error: "photo_too_large", maxBytes: MAX_PHOTO_BYTES }, 413);
  }
  if (photo.type !== "image/jpeg") {
    return json({ error: "photo_must_be_jpeg" }, 415);
  }

  const photoBuffer = await photo.arrayBuffer();
  const bytes = new Uint8Array(photoBuffer);
  const validJpeg = bytes.length >= 4 &&
    bytes[0] === 0xff && bytes[1] === 0xd8 && bytes[2] === 0xff &&
    bytes[bytes.length - 2] === 0xff && bytes[bytes.length - 1] === 0xd9;

  if (!validJpeg) return json({ error: "invalid_image_content" }, 415);

  const id = crypto.randomUUID();
  const photoKey = "barfi/" + id + ".jpg";
  const supabaseBase = env.SUPABASE_URL!.replace(/\/+$/, "");
  const shareUrl = new URL("/?barfi=" + encodeURIComponent(id), request.url).toString();

  try {
    await env.PAKAT_MEDIA.put(photoKey, photoBuffer, {
      httpMetadata: {
        contentType: "image/jpeg",
        cacheControl: "public, max-age=3600"
      },
      customMetadata: {
        source: "barfi",
        invite_id: id
      }
    });

    const insertResponse = await fetch(supabaseBase + "/rest/v1/barfi_invites", {
      method: "POST",
      headers: serviceHeaders(env, {
        "Content-Type": "application/json",
        Prefer: "return=minimal"
      }),
      body: JSON.stringify({
        id,
        recipient_name: recipientName,
        sender_name: senderName,
        photo_key: photoKey,
        photo_mime: "image/jpeg",
        photo_size_bytes: photo.size,
        notification_status: "pending"
      })
    });

    if (!insertResponse.ok) {
      await env.PAKAT_MEDIA.delete(photoKey);
      return json({ error: "invite_save_failed" }, 502);
    }
  } catch {
    try { await env.PAKAT_MEDIA.delete(photoKey); } catch {}
    return json({ error: "invite_storage_failed" }, 502);
  }

  const notification = await notifyTelegram(env, photoBuffer, recipientName, senderName, shareUrl);
  const updateValues: Record<string, unknown> = {
    notification_status: notification.status
  };
  if (notification.status === "sent") {
    updateValues.notified_at = new Date().toISOString();
    if (notification.messageId) updateValues.telegram_message_id = notification.messageId;
  }
  if (notification.error) updateValues.notification_error = notification.error;

  try {
    await updateNotification(env, id, updateValues);
  } catch {
    // The invitation and photo are already safely stored; notification status can be reconciled later.
  }

  return json({
    id,
    share_url: shareUrl,
    photo_url: new URL("/api/media/" + id, request.url).toString(),
    notification_status: notification.status
  }, 201);
}

export async function onRequestGet(context: PagesContext): Promise<Response> {
  const { request, env } = context;
  if (!supabaseReady(env)) return json({ error: "database_secret_not_configured" }, 503);

  const id = new URL(request.url).searchParams.get("id") || "";
  if (!UUID_PATTERN.test(id)) return json({ error: "invalid_invite_id" }, 400);

  const url = env.SUPABASE_URL!.replace(/\/+$/, "") +
    "/rest/v1/barfi_invites?id=eq." + encodeURIComponent(id) +
    "&select=id,recipient_name,sender_name,created_at";

  try {
    const response = await fetch(url, {
      headers: serviceHeaders(env, { Accept: "application/json" })
    });
    if (!response.ok) return json({ error: "invite_lookup_failed" }, 502);

    const rows = await response.json() as Array<{
      id: string;
      recipient_name: string;
      sender_name: string;
      created_at: string;
    }>;

    if (!rows.length) return json({ error: "invite_not_found" }, 404);
    const invite = rows[0];

    return json({
      id: invite.id,
      recipient_name: invite.recipient_name,
      sender_name: invite.sender_name,
      photo_url: new URL("/api/media/" + invite.id, request.url).toString(),
      created_at: invite.created_at
    });
  } catch {
    return json({ error: "invite_lookup_failed" }, 502);
  }
}
