import {appPath} from "./base-path";

import {axVaultKey,clearAxVault} from "./ax-save-vault";

let token = "";
let starting: Promise<string> | undefined;
const chunkSize = 3 * 1024 * 1024;

function post(endpoint: string, form: FormData, signal: AbortSignal) {
  return fetch(appPath("/_ax/" + endpoint), {
    method: "POST", credentials: "omit", cache: "no-store", body: form, signal,
  });
}

function envelope(current: string, csrf: string) {
  const form = new FormData();
  form.set("ax_token", current);
  form.set("ax_csrf", csrf);
  return form;
}

async function stagePhoto(file: File, current: string, csrf: string, signal: AbortSignal) {
  const start = envelope(current, csrf);
  start.set("size", String(file.size));
  const response = await post("upload/begin", start, signal);
  if (!response.ok) return response;
  const {upload} = await response.json();
  try {
    for (let offset = 0; offset < file.size; offset += chunkSize) {
      const part = envelope(current, csrf);
      part.set("upload", upload);
      part.set("offset", String(offset));
      part.set("chunk", file.slice(offset, offset + chunkSize), "part");
      const saved = await post("upload/part", part, signal);
      if (!saved.ok) return saved;
    }
    return upload as string;
  } catch (error) {
    const cancel = envelope(current, csrf);
    cancel.set("upload", upload);
    void post("upload/cancel", cancel, AbortSignal.timeout(5000)).catch(() => {});
    throw error;
  }
}

async function session() {
  if (token) return token;
  if (!starting) {
    starting = fetch(appPath("/_ax/session"), { method: "POST", credentials: "omit",
      cache: "no-store", signal: AbortSignal.timeout(12000) }).then(async response => {
      if (!response.ok) throw new Error("AX 작업 세션을 시작하지 못했습니다.");
      token = (await response.json()).token;
      return token;
    }).finally(() => { starting = undefined; });
  }
  return starting;
}

export async function axRequest(path: string, body: object | FormData | undefined, csrf: string, signal: AbortSignal) {
  const current = await session();
  const form = envelope(current, csrf);
  if (body instanceof FormData) body.forEach((value, key) => form.append(key, value));
  else if (body) form.set("ax_json", JSON.stringify(body));
  if(path==="/bootstrap")form.set("ax_vault",axVaultKey());
  const fileKey=path.startsWith("/saves/")?"file":"photo";
  const photo = form.get(fileKey);
  if ((path === "/photos/prepare" || fileKey==="file") && photo instanceof File && photo.size > 7 * 1024 * 1024) {
    const upload = await stagePhoto(photo, current, csrf, signal);
    if (upload instanceof Response) return upload;
    form.delete(fileKey);
    form.set("ax_upload", upload);
  }
  let response = await post(`${body ? "write" : "read"}/api${path}`, form, signal);
  if (response.status === 202) {
    const {ax_job} = await response.json();
    const job = "result/" + encodeURIComponent(ax_job);
    let delay = 300;
    do {
      await new Promise(resolve => setTimeout(resolve, delay));
      signal.throwIfAborted();
      response = await post(job, envelope(current, ""), signal);
      delay = Math.min(1500, delay * 1.5);
    } while (response.status === 202);
  }
  if (response.status === 401) {
    const data = await response.clone().json().catch(() => ({}));
    if (data.code === "ax_session_expired" && token === current) token = "";
  } else if (body && response.ok && ["/auth/pin", "/auth/logout"].includes(path)) {
    const data = await response.json();
    if (typeof data.ax_token !== "string") throw new Error("AX 로그인 상태를 갱신하지 못했습니다.");
    if (token === current) token = data.ax_token;
    delete data.ax_token;
    if(path==="/auth/logout")clearAxVault();
    return Response.json(data);
  }
  return response;
}
