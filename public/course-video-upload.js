(function (root, factory) {
  const api = factory();
  if (typeof module === "object" && module.exports) module.exports = api;
  root.SurplusCourseUpload = api;
})(typeof globalThis !== "undefined" ? globalThis : this, function () {
  const TUS_CHUNK_BYTES = 6 * 1024 * 1024;

  function bytesToBase64(value) {
    const bytes = new TextEncoder().encode(String(value));
    if (typeof Buffer !== "undefined") return Buffer.from(bytes).toString("base64");
    let binary = "";
    for (let index = 0; index < bytes.length; index += 1) {
      binary += String.fromCharCode(bytes[index]);
    }
    return btoa(binary);
  }

  function tusMetadata(fields) {
    return Object.entries(fields)
      .filter(([, value]) => value !== undefined && value !== null && value !== "")
      .map(([key, value]) => `${key} ${bytesToBase64(value)}`)
      .join(",");
  }

  function absoluteUploadUrl(uploadUrl, endpoint) {
    if (!uploadUrl) return "";
    if (/^https?:\/\//i.test(uploadUrl)) return uploadUrl;
    const base = new URL(endpoint);
    return `${base.origin}${uploadUrl.startsWith("/") ? uploadUrl : `/${uploadUrl}`}`;
  }

  async function responseError(response, fallback) {
    const text = typeof response.text === "function" ? await response.text().catch(() => "") : "";
    const message = String(text || "").replace(/\s+/g, " ").trim().slice(0, 180);
    return message || fallback;
  }

  async function readOffset(fetchImpl, uploadUrl, headers) {
    const head = await fetchImpl(uploadUrl, { method: "HEAD", headers });
    if (!head.ok) return null;
    const offset = Number(head.headers.get("upload-offset"));
    return Number.isFinite(offset) && offset >= 0 ? offset : null;
  }

  async function uploadWithTus(file, instructions, options = {}) {
    if (!file || !Number.isFinite(file.size) || file.size < 1) {
      throw new Error("Choose a video file.");
    }
    if (!instructions?.endpoint || !instructions.token || !instructions.bucket || !instructions.objectPath) {
      throw new Error("The upload link is missing. Try again.");
    }
    const fetchImpl = options.fetch || fetch;
    const headers = {
      "tus-resumable": "1.0.0",
      "x-signature": instructions.token
    };
    let uploadUrl = absoluteUploadUrl(options.resumeUrl || "", instructions.endpoint);
    let offset = 0;
    if (!uploadUrl) {
      const created = await fetchImpl(instructions.endpoint, {
        method: "POST",
        headers: {
          ...headers,
          "Upload-Length": String(file.size),
          "Upload-Metadata": tusMetadata({
            bucketName: instructions.bucket,
            objectName: instructions.objectPath,
            contentType: instructions.contentType,
            cacheControl: "3600"
          }),
          "x-upsert": "false"
        }
      });
      if (!created.ok) {
        throw new Error(await responseError(created, "The upload did not start. Try again."));
      }
      uploadUrl = absoluteUploadUrl(created.headers.get("location"), instructions.endpoint);
      if (!uploadUrl) throw new Error("The upload did not start. Try again.");
      if (typeof options.onCreated === "function") options.onCreated({ uploadUrl });
    } else {
      const resumed = await readOffset(fetchImpl, uploadUrl, headers);
      if (resumed === null) {
        return uploadWithTus(file, instructions, { ...options, resumeUrl: "" });
      }
      offset = Math.min(resumed, file.size);
    }

    if (typeof options.onProgress === "function") {
      options.onProgress({ uploaded: offset, total: file.size });
    }

    let stalls = 0;
    while (offset < file.size) {
      const end = Math.min(file.size, offset + TUS_CHUNK_BYTES);
      const chunk = file.slice(offset, end);
      const patched = await fetchImpl(uploadUrl, {
        method: "PATCH",
        headers: {
          ...headers,
          "Upload-Offset": String(offset),
          "Content-Type": "application/offset+octet-stream"
        },
        body: chunk
      });
      if (!patched.ok) {
        stalls += 1;
        if (stalls > 3) {
          const error = new Error(await responseError(patched, "The upload stopped. Choose the same file to continue."));
          error.uploadUrl = uploadUrl;
          error.offset = offset;
          throw error;
        }
        const serverOffset = await readOffset(fetchImpl, uploadUrl, headers);
        if (serverOffset === null || serverOffset < offset) {
          const error = new Error("The upload stopped. Choose the same file to continue.");
          error.uploadUrl = uploadUrl;
          error.offset = offset;
          throw error;
        }
        offset = serverOffset;
        continue;
      }
      const next = Number(patched.headers.get("upload-offset"));
      const advanced = Number.isFinite(next) && next > offset ? next : end;
      if (advanced <= offset) {
        stalls += 1;
        if (stalls > 3) throw new Error("The upload stopped. Choose the same file to continue.");
        continue;
      }
      stalls = 0;
      offset = advanced;
      if (typeof options.onProgress === "function") {
        options.onProgress({ uploaded: offset, total: file.size });
      }
    }
    return { uploadUrl };
  }

  return { TUS_CHUNK_BYTES, tusMetadata, uploadWithTus };
});
