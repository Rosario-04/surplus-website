"use strict";

const crypto = require("crypto");

const COURSE_MODULES = [
  { key: "1", title: "Own Your Future" },
  { key: "2", title: "Take Control of Your Money" },
  { key: "3", title: "Grow Your Income" },
  { key: "4", title: "Start Your Side Business" },
  { key: "5", title: "Work Smarter with AI" },
  { key: "6", title: "Build Long-Term Wealth" }
];

const COURSE_VIDEO_BUCKET = "course-videos";
const DEFAULT_MAX_BYTES = 50 * 1024 * 1024;
const THUMBNAIL_MAX_BYTES = 5 * 1024 * 1024;
const PLAYBACK_SECONDS = 60 * 60;
const UPLOAD_SECONDS = 2 * 60 * 60;
const VIDEO_TYPES = {
  "video/mp4": "mp4",
  "video/webm": "webm",
  "video/quicktime": "mov"
};
const IMAGE_TYPES = {
  "image/jpeg": "jpg",
  "image/png": "png",
  "image/webp": "webp"
};

function courseVideoMaxBytes() {
  const raw = Number(process.env.COURSE_VIDEO_MAX_BYTES || DEFAULT_MAX_BYTES);
  if (!Number.isFinite(raw) || raw < 1) return DEFAULT_MAX_BYTES;
  return Math.min(Math.floor(raw), 500 * 1024 * 1024 * 1024);
}

function formatByteLimit(bytes) {
  if (bytes >= 1024 * 1024 * 1024 && bytes % (1024 * 1024 * 1024) === 0) {
    return `${bytes / (1024 * 1024 * 1024)} GB`;
  }
  if (bytes >= 1024 * 1024) return `${Math.round(bytes / (1024 * 1024))} MB`;
  return `${Math.max(1, Math.round(bytes / 1024))} KB`;
}

function fail(statusCode, message) {
  const error = new Error(message);
  error.statusCode = statusCode;
  return error;
}

function isUuid(value) {
  return /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(String(value || ""));
}

function moduleByKey(value) {
  const key = String(value || "").trim();
  return COURSE_MODULES.find((module) => module.key === key) || null;
}

function cleanText(value, maxLength) {
  return String(value || "").trim().replace(/\s+/g, " ").slice(0, maxLength);
}

function contentType(value) {
  return String(value || "").split(";")[0].trim().toLowerCase();
}

function displayFileName(name) {
  const base = String(name || "video").split(/[/\\]/).pop();
  const clean = base.replace(/[^\w.\- ()]+/g, "").replace(/\s+/g, " ").trim();
  return (clean || "video").slice(0, 180);
}

function parseDuration(value) {
  if (value === undefined) return { ok: true, present: false, value: null };
  if (value === null || value === "") return { ok: true, present: true, value: null };
  if (typeof value === "number" && Number.isInteger(value)) {
    if (value < 0 || value > 86400) return { ok: false, error: "Use a length like 12:04." };
    return { ok: true, present: true, value };
  }
  const text = String(value).trim();
  if (/^\d+$/.test(text)) {
    const seconds = Number(text);
    if (seconds > 86400) return { ok: false, error: "Use a length like 12:04." };
    return { ok: true, present: true, value: seconds };
  }
  const parts = text.split(":");
  if (parts.length < 2 || parts.length > 3 || parts.some((part) => !/^\d+$/.test(part.trim()))) {
    return { ok: false, error: "Use a length like 12:04." };
  }
  const nums = parts.map((part) => Number(part.trim()));
  if (nums.slice(1).some((part) => part > 59)) return { ok: false, error: "Use a length like 12:04." };
  const seconds = nums.length === 3 ? nums[0] * 3600 + nums[1] * 60 + nums[2] : nums[0] * 60 + nums[1];
  if (seconds > 86400) return { ok: false, error: "Use a length under 24 hours." };
  return { ok: true, present: true, value: seconds };
}

function formatDuration(seconds) {
  if (!Number.isInteger(seconds) || seconds < 0) return "";
  const hours = Math.floor(seconds / 3600);
  const minutes = Math.floor((seconds % 3600) / 60);
  const remain = seconds % 60;
  const pad = (value) => String(value).padStart(2, "0");
  if (hours) return `${hours}:${pad(minutes)}:${pad(remain)}`;
  return `${minutes}:${pad(remain)}`;
}

function parseExternalVideo(input) {
  const raw = String(input || "").trim();
  if (!raw) return { error: "Paste a YouTube or Vimeo link." };
  let url;
  try {
    url = new URL(raw);
  } catch {
    return { error: "Paste a YouTube or Vimeo link." };
  }
  if (url.protocol !== "https:" && url.protocol !== "http:") {
    return { error: "Paste a YouTube or Vimeo link." };
  }
  const host = url.hostname.replace(/^www\./, "").toLowerCase();
  if (["youtube.com", "m.youtube.com", "music.youtube.com", "youtube-nocookie.com", "youtu.be"].includes(host)) {
    let id = "";
    if (host === "youtu.be") id = url.pathname.split("/").filter(Boolean)[0] || "";
    else if (/^\/(embed|shorts|live)\//.test(url.pathname)) id = url.pathname.split("/").filter(Boolean)[1] || "";
    else id = url.searchParams.get("v") || "";
    id = id.split(/[?&#]/)[0];
    if (!/^[A-Za-z0-9_-]{11}$/.test(id)) return { error: "That YouTube link does not include a video." };
    return {
      provider: "youtube",
      id,
      watchUrl: `https://www.youtube.com/watch?v=${id}`,
      embedUrl: `https://www.youtube-nocookie.com/embed/${id}`,
      posterUrl: `https://i.ytimg.com/vi/${id}/hqdefault.jpg`
    };
  }
  if (host === "vimeo.com" || host === "player.vimeo.com") {
    const id = [...url.pathname.split("/").filter(Boolean)].reverse().find((part) => /^\d+$/.test(part)) || "";
    if (!/^\d{6,12}$/.test(id)) return { error: "That Vimeo link does not include a video." };
    return {
      provider: "vimeo",
      id,
      watchUrl: `https://vimeo.com/${id}`,
      embedUrl: `https://player.vimeo.com/video/${id}`,
      posterUrl: null
    };
  }
  return { error: "Paste a YouTube or Vimeo link." };
}

function encodeObjectPath(objectPath) {
  return String(objectPath || "").split("/").map((part) => encodeURIComponent(part)).join("/");
}

function storageHost(supabaseUrl) {
  try {
    const url = new URL(supabaseUrl);
    const ref = url.hostname.split(".")[0];
    if (url.hostname.endsWith(".supabase.co") && ref) {
      return `https://${ref}.storage.supabase.co`;
    }
    return url.origin;
  } catch {
    return "";
  }
}

function tusEndpoint(supabaseUrl) {
  const host = storageHost(supabaseUrl);
  return host ? `${host}/storage/v1/upload/resumable` : "";
}

function uploadToken(payload) {
  if (!payload || typeof payload !== "object") return "";
  if (typeof payload.token === "string" && payload.token) return payload.token;
  const rawUrl = payload.url || payload.signedUrl || payload.signedURL || "";
  try {
    return new URL(rawUrl, "https://storage.local").searchParams.get("token") || "";
  } catch {
    return "";
  }
}

function signedObjectUrl(payload, supabaseUrl) {
  const raw = payload?.signedURL || payload?.signedUrl || "";
  if (!raw || typeof raw !== "string") return "";
  if (/^https?:\/\//i.test(raw)) return raw;
  const prefix = String(supabaseUrl || "").replace(/\/$/, "");
  if (raw.startsWith("/storage/v1/")) return `${prefix}${raw}`;
  if (raw.startsWith("/object/")) return `${prefix}/storage/v1${raw}`;
  return `${prefix}/storage/v1/${raw.replace(/^\//, "")}`;
}

function safePosterUrl(value) {
  try {
    const url = new URL(String(value || ""));
    if (url.protocol !== "https:") return null;
    const host = url.hostname.toLowerCase();
    if (host === "i.ytimg.com" || host === "img.youtube.com" || host.endsWith(".vimeocdn.com") || host === "vimeocdn.com") {
      return url.href;
    }
  } catch {
    return null;
  }
  return null;
}

function missingRelation(error) {
  const text = `${error?.message || ""} ${error?.detail || ""}`.toLowerCase();
  return text.includes("schema cache") || text.includes("does not exist") || text.includes("pgrst205") || text.includes("42p01");
}

function videoLimits() {
  const maxBytes = courseVideoMaxBytes();
  return {
    maxBytes,
    maxLabel: formatByteLimit(maxBytes),
    thumbnailMaxBytes: THUMBNAIL_MAX_BYTES,
    bucket: COURSE_VIDEO_BUCKET
  };
}

function adminVideo(row) {
  return {
    id: row.id,
    moduleKey: row.module_key,
    title: row.title,
    description: row.description || "",
    sortOrder: row.sort_order,
    published: row.published === true,
    homepage: row.is_homepage === true,
    provider: row.source_type === "upload" ? "file" : row.source_type,
    durationSeconds: Number.isInteger(row.duration_seconds) ? row.duration_seconds : null,
    durationLabel: formatDuration(row.duration_seconds),
    fileName: row.file_name || "",
    fileSizeBytes: row.file_size_bytes == null ? null : Number(row.file_size_bytes),
    updatedAt: row.updated_at || null
  };
}

function memberVideo(row, extras) {
  return {
    id: row.id,
    moduleKey: row.module_key,
    title: row.title,
    description: row.description || "",
    sortOrder: row.sort_order,
    provider: row.source_type === "upload" ? "file" : row.source_type,
    durationSeconds: Number.isInteger(row.duration_seconds) ? row.duration_seconds : null,
    durationLabel: formatDuration(row.duration_seconds),
    playbackUrl: extras.playbackUrl || "",
    posterUrl: extras.posterUrl || "",
    expiresAt: extras.expiresAt || null,
    completed: extras.completed === true
  };
}

function publicHomepageVideo(row, siteUrl) {
  if (!row) return null;
  const origin = String(siteUrl || "").replace(/\/$/, "");
  const provider = row.source_type === "upload" ? "file" : row.source_type;
  const parsed = provider === "file" ? null : parseExternalVideo(row.external_url);
  if (parsed?.error) return null;
  const directPoster = safePosterUrl(row.poster_url) || safePosterUrl(parsed?.posterUrl);
  const posterUrl = row.thumbnail_path ? `${origin}/api/public/homepage-video/poster` : directPoster;
  const durationSeconds = Number.isInteger(row.duration_seconds) ? row.duration_seconds : null;
  if (provider === "file") {
    return {
      title: row.title,
      description: row.description || "",
      provider,
      player: "video",
      url: `${origin}/api/public/homepage-video/media`,
      watchUrl: null,
      embedUrl: null,
      posterUrl,
      durationSeconds
    };
  }
  return {
    title: row.title,
    description: row.description || "",
    provider,
    player: "iframe",
    url: parsed.embedUrl,
    watchUrl: parsed.watchUrl,
    embedUrl: parsed.embedUrl,
    posterUrl,
    durationSeconds
  };
}

function createCourseVideoApi(deps) {
  const publicHits = new Map();

  function configured() {
    return deps.supabaseConfigured();
  }

  async function requireAdmin(req) {
    const member = await deps.getAuthenticatedMember(req);
    if (!deps.isAdminMember(member)) throw fail(403, "Administrator access is required.");
    return member;
  }

  async function requireActiveMember(req) {
    const member = await deps.getAuthenticatedMember(req);
    if (!member) throw fail(401, "Sign in to watch course videos.");
    if (!deps.membershipAllowsAccess(member)) {
      throw fail(403, "An active Surplus membership is required to watch course videos.");
    }
    return member;
  }

  async function selectVideos(filters = {}) {
    return deps.supabaseSelect("course_videos", {
      select: "id,module_key,title,description,sort_order,published,is_homepage,source_type,storage_path,thumbnail_path,poster_url,duration_seconds,file_name,file_size_bytes,mime_type,external_url,external_id,updated_at",
      order: "sort_order.asc,id.asc",
      limit: "500",
      ...filters
    });
  }

  async function videoById(id) {
    const rows = await selectVideos({ id: `eq.${id}`, limit: "1" });
    return rows[0] || null;
  }

  async function signPlayback(objectPath, seconds = PLAYBACK_SECONDS) {
    if (!objectPath) return "";
    const payload = await deps.storageRequest(
      "POST",
      `object/sign/${COURSE_VIDEO_BUCKET}/${encodeObjectPath(objectPath)}`,
      { expiresIn: seconds }
    );
    return signedObjectUrl(payload, deps.supabaseUrl());
  }

  async function posterFor(row, { sign = true } = {}) {
    if (row.thumbnail_path && sign) {
      try {
        return await signPlayback(row.thumbnail_path);
      } catch (error) {
        console.warn("Course video cover could not be signed:", error.message);
      }
    }
    return safePosterUrl(row.poster_url) || "";
  }

  async function playbackFor(row) {
    if (row.source_type === "upload") {
      const expiresAt = new Date(Date.now() + PLAYBACK_SECONDS * 1000).toISOString();
      const playbackUrl = await signPlayback(row.storage_path);
      return { playbackUrl, posterUrl: await posterFor(row), expiresAt };
    }
    const parsed = parseExternalVideo(row.external_url);
    if (parsed.error) return { playbackUrl: "", posterUrl: "" };
    return { playbackUrl: parsed.embedUrl, posterUrl: (await posterFor(row, { sign: true })) || parsed.posterUrl || "" };
  }

  async function clearHomepage(exceptId) {
    const filters = { is_homepage: "eq.true" };
    if (exceptId) filters.id = `neq.${exceptId}`;
    await deps.supabasePatch("course_videos", filters, {
      is_homepage: false,
      updated_at: new Date().toISOString()
    });
  }

  function uploadKind(kind, type, size) {
    const normalized = contentType(type);
    if (kind === "thumbnail") {
      if (!IMAGE_TYPES[normalized]) throw fail(400, "Use a JPG, PNG, or WebP cover image.");
      if (!Number.isInteger(size) || size < 1 || size > THUMBNAIL_MAX_BYTES) {
        throw fail(400, "That cover image is too large. Keep it under 5 MB.");
      }
      return { contentType: normalized, extension: IMAGE_TYPES[normalized] };
    }
    if (kind !== "video") throw fail(400, "Choose a video or a cover image.");
    if (!VIDEO_TYPES[normalized]) throw fail(400, "Use an MP4, WebM, or MOV video. MP4 works best on phones.");
    const maxBytes = courseVideoMaxBytes();
    if (!Number.isInteger(size) || size < 1 || size > maxBytes) {
      throw fail(400, `That file is too large. The current limit is ${formatByteLimit(maxBytes)}. A YouTube or Vimeo link works for a longer video.`);
    }
    return { contentType: normalized, extension: VIDEO_TYPES[normalized] };
  }

  async function createUpload(admin, body) {
    const module = moduleByKey(body.moduleKey);
    if (!module) throw fail(400, "Choose one of the six modules.");
    const kind = body.kind === "thumbnail" ? "thumbnail" : "video";
    const file = uploadKind(kind, body.contentType, Number(body.fileSize));
    let videoId = null;
    if (body.videoId) {
      if (!isUuid(body.videoId)) throw fail(400, "That video could not be found.");
      const existing = await videoById(body.videoId);
      if (!existing || existing.module_key !== module.key) throw fail(404, "That video could not be found.");
      videoId = existing.id;
    }
    const uploadId = crypto.randomUUID();
    const folder = kind === "thumbnail" ? "thumbnails" : "videos";
    const objectPath = `${folder}/${module.key}/${uploadId}.${file.extension}`;
    let signed;
    try {
      signed = await deps.storageRequest(
        "POST",
        `object/upload/sign/${COURSE_VIDEO_BUCKET}/${encodeObjectPath(objectPath)}`,
        {}
      );
    } catch (error) {
      console.error("Course video upload link failed:", error.detail || error.message);
      throw fail(503, "The video bucket is not ready. Run supabase-course-videos.sql in the Supabase SQL editor.");
    }
    const token = uploadToken(signed);
    if (!token) throw fail(503, "The video bucket did not return an upload link.");
    const expiresAt = new Date(Date.now() + UPLOAD_SECONDS * 1000).toISOString();
    await deps.supabaseInsert("course_video_uploads", {
      id: uploadId,
      module_key: module.key,
      video_id: videoId,
      kind,
      object_path: objectPath,
      content_type: file.contentType,
      file_name: displayFileName(body.fileName),
      file_size_bytes: Number(body.fileSize),
      created_by: admin.id,
      expires_at: expiresAt
    });
    return {
      uploadId,
      bucket: COURSE_VIDEO_BUCKET,
      objectPath,
      token,
      endpoint: tusEndpoint(deps.supabaseUrl()),
      contentType: file.contentType,
      expiresAt
    };
  }

  async function consumeUpload(uploadId, { moduleKey, videoId, kind }) {
    if (!isUuid(uploadId)) throw fail(400, "That upload could not be found. Add the file again.");
    const rows = await deps.supabaseSelect("course_video_uploads", {
      select: "*",
      id: `eq.${uploadId}`,
      consumed_at: "is.null",
      expires_at: `gt.${new Date().toISOString()}`,
      limit: "1"
    });
    const upload = rows[0];
    if (!upload || upload.module_key !== moduleKey || upload.kind !== kind) {
      throw fail(400, "That upload expired. Add the file again.");
    }
    if (videoId && upload.video_id && upload.video_id !== videoId) {
      throw fail(400, "That upload belongs to a different video.");
    }
    let info;
    try {
      info = await deps.storageRequest(
        "GET",
        `object/info/${COURSE_VIDEO_BUCKET}/${encodeObjectPath(upload.object_path)}`
      );
    } catch (error) {
      if (error.statusCode === 404 || error.statusCode === 400) {
        throw fail(400, "The upload has not finished yet. Wait until the progress bar completes, then save.");
      }
      throw error;
    }
    const size = Number(info?.size ?? info?.metadata?.size ?? upload.file_size_bytes);
    if (!Number.isFinite(size) || size < 1) {
      throw fail(400, "The upload has not finished yet. Wait until the progress bar completes, then save.");
    }
    const claimed = await deps.supabasePatch("course_video_uploads", {
      id: `eq.${upload.id}`,
      consumed_at: "is.null"
    }, { consumed_at: new Date().toISOString() });
    if (!claimed) throw fail(400, "That upload was already used. Add the file again.");
    return upload;
  }

  async function removeStored(paths) {
    const prefixes = [...new Set(paths.filter(Boolean))];
    if (!prefixes.length) return;
    try {
      await deps.storageRequest("DELETE", `object/${COURSE_VIDEO_BUCKET}`, { prefixes });
    } catch (error) {
      console.warn("Course video file cleanup failed:", error.detail || error.message);
    }
  }

  async function vimeoDetails(id) {
    const controller = new AbortController();
    const timeout = setTimeout(() => controller.abort(), 4000);
    try {
      const response = await deps.fetchImpl(
        `https://vimeo.com/api/oembed.json?url=${encodeURIComponent(`https://vimeo.com/${id}`)}`,
        { signal: controller.signal }
      );
      if (!response.ok) return null;
      const data = await response.json();
      const duration = Number(data.duration);
      let posterUrl = null;
      try {
        const poster = new URL(data.thumbnail_url);
        if (poster.protocol === "https:" && (poster.hostname === "vimeocdn.com" || poster.hostname.endsWith(".vimeocdn.com"))) {
          posterUrl = poster.href;
        }
      } catch {
        posterUrl = null;
      }
      return {
        duration: Number.isFinite(duration) && duration >= 0 && duration <= 86400 ? Math.round(duration) : null,
        posterUrl
      };
    } catch {
      return null;
    } finally {
      clearTimeout(timeout);
    }
  }

  async function linkFields(url, requestedDuration) {
    const parsed = parseExternalVideo(url);
    if (parsed.error) throw fail(400, parsed.error);
    let duration = requestedDuration;
    let posterUrl = parsed.posterUrl;
    if (parsed.provider === "vimeo" && (duration == null || !posterUrl)) {
      const details = await vimeoDetails(parsed.id);
      if (duration == null && details?.duration != null) duration = details.duration;
      if (!posterUrl && details?.posterUrl) posterUrl = details.posterUrl;
    }
    return {
      source_type: parsed.provider,
      external_url: parsed.watchUrl,
      external_id: parsed.id,
      poster_url: posterUrl,
      duration_seconds: duration,
      storage_path: null,
      file_name: null,
      file_size_bytes: null,
      mime_type: null
    };
  }

  function readLessonFields(body, { requireTitle }) {
    const title = body.title === undefined ? undefined : cleanText(body.title, 120);
    if (requireTitle && !title) throw fail(400, "Give the video a title.");
    if (title !== undefined && !title) throw fail(400, "Give the video a title.");
    const description = body.description === undefined ? undefined : cleanText(body.description, 2000);
    const duration = parseDuration(body.duration);
    if (!duration.ok) throw fail(400, duration.error);
    const published = body.published === undefined ? undefined : body.published === true;
    const homepage = body.homepage === undefined ? undefined : body.homepage === true;
    return { title, description, duration, published, homepage };
  }

  async function nextSortOrder(moduleKey) {
    const rows = await deps.supabaseSelect("course_videos", {
      select: "sort_order",
      module_key: `eq.${moduleKey}`,
      order: "sort_order.desc",
      limit: "1"
    });
    return Number(rows[0]?.sort_order || 0) + 1;
  }

  function assertOneSource(body) {
    if (body.uploadId && String(body.externalUrl || "").trim()) {
      throw fail(400, "Choose a file or a link, not both.");
    }
  }

  async function createVideo(admin, body) {
    const module = moduleByKey(body.moduleKey);
    if (!module) throw fail(400, "Choose one of the six modules.");
    assertOneSource(body);
    const fields = readLessonFields(body, { requireTitle: true });
    const row = {
      id: crypto.randomUUID(),
      module_key: module.key,
      title: fields.title,
      description: fields.description || "",
      sort_order: await nextSortOrder(module.key),
      published: fields.published === true,
      is_homepage: false,
      duration_seconds: fields.duration.value,
      created_by: admin.id,
      updated_at: new Date().toISOString()
    };
    if (body.uploadId) {
      const upload = await consumeUpload(body.uploadId, { moduleKey: module.key, kind: "video" });
      Object.assign(row, {
        source_type: "upload",
        storage_path: upload.object_path,
        file_name: upload.file_name,
        file_size_bytes: upload.file_size_bytes,
        mime_type: upload.content_type,
        external_url: null,
        external_id: null
      });
    } else if (body.externalUrl) {
      Object.assign(row, await linkFields(body.externalUrl, fields.duration.present ? fields.duration.value : null));
      if (!fields.duration.present) row.duration_seconds = row.duration_seconds ?? null;
    } else {
      throw fail(400, "Upload a video or paste a YouTube or Vimeo link.");
    }
    if (body.thumbnailUploadId) {
      const thumb = await consumeUpload(body.thumbnailUploadId, { moduleKey: module.key, kind: "thumbnail" });
      row.thumbnail_path = thumb.object_path;
    }
    if (fields.homepage) await clearHomepage();
    row.is_homepage = fields.homepage === true;
    const saved = await deps.supabaseInsert("course_videos", row);
    return saved || row;
  }

  async function updateVideo(id, body) {
    if (!isUuid(id)) throw fail(404, "That video could not be found.");
    assertOneSource(body);
    const existing = await videoById(id);
    if (!existing) throw fail(404, "That video could not be found.");
    const fields = readLessonFields(body, { requireTitle: false });
    const update = { updated_at: new Date().toISOString() };
    if (fields.title !== undefined) update.title = fields.title;
    if (fields.description !== undefined) update.description = fields.description;
    if (fields.published !== undefined) update.published = fields.published;
    if (fields.duration.present) update.duration_seconds = fields.duration.value;
    const removed = [];
    if (body.uploadId) {
      const upload = await consumeUpload(body.uploadId, {
        moduleKey: existing.module_key,
        videoId: existing.id,
        kind: "video"
      });
      if (existing.storage_path && existing.storage_path !== upload.object_path) removed.push(existing.storage_path);
      Object.assign(update, {
        source_type: "upload",
        storage_path: upload.object_path,
        file_name: upload.file_name,
        file_size_bytes: upload.file_size_bytes,
        mime_type: upload.content_type,
        external_url: null,
        external_id: null
      });
    } else if (body.externalUrl) {
      const linked = await linkFields(body.externalUrl, fields.duration.present ? fields.duration.value : existing.duration_seconds);
      if (existing.storage_path) removed.push(existing.storage_path);
      Object.assign(update, linked);
    }
    if (body.clearThumbnail === true) {
      if (existing.thumbnail_path) removed.push(existing.thumbnail_path);
      update.thumbnail_path = null;
    }
    if (body.thumbnailUploadId) {
      const thumb = await consumeUpload(body.thumbnailUploadId, {
        moduleKey: existing.module_key,
        videoId: existing.id,
        kind: "thumbnail"
      });
      if (existing.thumbnail_path && existing.thumbnail_path !== thumb.object_path) removed.push(existing.thumbnail_path);
      update.thumbnail_path = thumb.object_path;
    }
    if (fields.homepage === true) {
      await clearHomepage(existing.id);
      update.is_homepage = true;
    } else if (fields.homepage === false) {
      update.is_homepage = false;
    }
    const saved = await deps.supabasePatch("course_videos", { id: `eq.${existing.id}` }, update);
    await removeStored(removed);
    return saved || { ...existing, ...update };
  }

  async function deleteVideo(id) {
    if (!isUuid(id)) throw fail(404, "That video could not be found.");
    const existing = await videoById(id);
    if (!existing) throw fail(404, "That video could not be found.");
    await deps.supabaseDelete("course_videos", { id: `eq.${existing.id}` });
    await removeStored([existing.storage_path, existing.thumbnail_path]);
  }

  async function reorder(body) {
    const module = moduleByKey(body.moduleKey);
    if (!module) throw fail(400, "Choose one of the six modules.");
    if (!Array.isArray(body.ids) || body.ids.some((id) => !isUuid(id))) {
      throw fail(400, "The video order is not valid.");
    }
    const rows = await selectVideos({ module_key: `eq.${module.key}` });
    const current = rows.map((row) => row.id);
    const next = body.ids.map(String);
    if (current.length !== next.length || current.some((id) => !next.includes(id)) || new Set(next).size !== next.length) {
      throw fail(400, "Refresh the list, then try the order again.");
    }
    for (let index = 0; index < next.length; index += 1) {
      await deps.supabasePatch("course_videos", { id: `eq.${next[index]}` }, {
        sort_order: index + 1,
        updated_at: new Date().toISOString()
      });
    }
  }

  async function withPlayback(row) {
    let media = { playbackUrl: "", posterUrl: "" };
    try {
      media = await playbackFor(row);
    } catch (error) {
      console.warn("Course video playback link failed:", error.detail || error.message);
    }
    return { ...adminVideo(row), ...media };
  }

  function sendFailure(res, error) {
    const missing = missingRelation(error);
    const status = missing ? 503 : (error.statusCode || 500);
    if (status >= 500) console.error("Course video request failed:", error.detail || error.message);
    const message = missing
      ? "Course videos are not set up yet. Run supabase-course-videos.sql in the Supabase SQL editor."
      : (status >= 500 ? "Course videos could not be saved. Try again." : error.message);
    deps.sendJson(res, status, { error: message });
  }

  async function handleAdmin(req, res, requestUrl) {
    if (!configured()) return deps.sendJson(res, 503, { error: "Course video storage is not configured." });
    let admin;
    try {
      admin = await requireAdmin(req);
    } catch (error) {
      return deps.sendJson(res, error.statusCode || 403, { error: error.message });
    }
    const parts = requestUrl.pathname.split("/").filter(Boolean);
    try {
      if (parts.length === 3 && req.method === "GET") {
        const rows = await selectVideos();
        return deps.sendJson(res, 200, {
          modules: COURSE_MODULES,
          limits: videoLimits(),
          videos: rows.map(adminVideo)
        });
      }
      if (parts.length === 4 && parts[3] === "uploads" && req.method === "POST") {
        const body = await deps.readJsonBody(req, 32_000);
        return deps.sendJson(res, 200, { upload: await createUpload(admin, body) });
      }
      if (parts.length === 4 && parts[3] === "reorder" && req.method === "POST") {
        const body = await deps.readJsonBody(req, 32_000);
        await reorder(body);
        return deps.sendJson(res, 200, { ok: true });
      }
      if (parts.length === 3 && req.method === "POST") {
        const body = await deps.readJsonBody(req, 32_000);
        return deps.sendJson(res, 200, { video: adminVideo(await createVideo(admin, body)) });
      }
      if (parts.length === 4 && isUuid(parts[3]) && req.method === "GET") {
        const row = await videoById(parts[3]);
        if (!row) return deps.sendJson(res, 404, { error: "That video could not be found." });
        return deps.sendJson(res, 200, { video: await withPlayback(row) });
      }
      if (parts.length === 4 && isUuid(parts[3]) && req.method === "PATCH") {
        const body = await deps.readJsonBody(req, 32_000);
        return deps.sendJson(res, 200, { video: adminVideo(await updateVideo(parts[3], body)) });
      }
      if (parts.length === 4 && isUuid(parts[3]) && req.method === "DELETE") {
        await deleteVideo(parts[3]);
        return deps.sendJson(res, 200, { ok: true });
      }
      return deps.sendJson(res, 405, { error: "Method not allowed" });
    } catch (error) {
      if (error?.statusCode === 413 || error?.message === "Invalid JSON") {
        return deps.sendJson(res, error.statusCode === 413 ? 413 : 400, {
          error: error.statusCode === 413 ? "That request is too large." : "The video details could not be read."
        });
      }
      return sendFailure(res, error);
    }
  }

  async function handleMember(req, res, requestUrl) {
    let member;
    try {
      member = await requireActiveMember(req);
    } catch (error) {
      return deps.sendPrivateJson(res, error.statusCode || 401, { error: error.message });
    }
    const parts = requestUrl.pathname.split("/").filter(Boolean);
    try {
      if (parts.length === 3 && req.method === "GET") {
        const module = moduleByKey(requestUrl.searchParams.get("module"));
        if (!module) return deps.sendPrivateJson(res, 400, { error: "Choose one of the six modules." });
        const rows = await selectVideos({ module_key: `eq.${module.key}`, published: "eq.true" });
        const ids = rows.map((row) => row.id);
        let done = new Set();
        if (ids.length) {
          const completions = await deps.supabaseSelect("course_video_completions", {
            select: "video_id",
            member_id: `eq.${member.id}`,
            video_id: `in.(${ids.join(",")})`,
            limit: "500"
          });
          done = new Set(completions.map((row) => row.video_id));
        }
        const videos = [];
        for (const row of rows) {
          let media = { playbackUrl: "", posterUrl: "" };
          try {
            media = await playbackFor(row);
          } catch (error) {
            console.warn("Member course video link failed:", error.detail || error.message);
          }
          videos.push(memberVideo(row, { ...media, completed: done.has(row.id) }));
        }
        return deps.sendPrivateJson(res, 200, { module: module.key, videos });
      }
      if (parts.length === 5 && parts[4] === "complete" && isUuid(parts[3]) && req.method === "POST") {
        const body = await deps.readJsonBody(req);
        const row = await videoById(parts[3]);
        if (!row || row.published !== true) {
          return deps.sendPrivateJson(res, 404, { error: "That video could not be found." });
        }
        const completed = body.completed !== false;
        if (completed) {
          await deps.supabaseUpsert("course_video_completions", {
            member_id: member.id,
            video_id: row.id,
            completed_at: new Date().toISOString()
          }, "member_id,video_id");
        } else {
          await deps.supabaseDelete("course_video_completions", {
            member_id: `eq.${member.id}`,
            video_id: `eq.${row.id}`
          });
        }
        return deps.sendPrivateJson(res, 200, { ok: true, completed });
      }
      return deps.sendPrivateJson(res, 405, { error: "Method not allowed" });
    } catch (error) {
      const missing = missingRelation(error);
      if (missing && req.method === "GET") {
        return deps.sendPrivateJson(res, 200, { module: requestUrl.searchParams.get("module"), videos: [] });
      }
      if (missing) {
        return deps.sendPrivateJson(res, 503, {
          error: "Course videos are not set up yet. Run supabase-course-videos.sql in the Supabase SQL editor."
        });
      }
      console.error("Member course video request failed:", error.detail || error.message);
      return deps.sendPrivateJson(res, error.statusCode || 500, {
        error: error.statusCode ? error.message : "Course videos could not be loaded. Try again."
      });
    }
  }

  function limited(ip) {
    const now = Date.now();
    const recent = (publicHits.get(ip) || []).filter((time) => now - time < 60_000);
    recent.push(now);
    publicHits.set(ip, recent);
    return recent.length > 120;
  }

  async function homepageRow() {
    const rows = await selectVideos({ is_homepage: "eq.true", limit: "1" });
    return rows[0] || null;
  }

  async function handlePublic(req, res, requestUrl) {
    if (req.method !== "GET") return deps.sendJson(res, 405, { error: "Method not allowed" });
    if (!configured()) return deps.sendJson(res, 200, { configured: false, video: null });
    if (limited(deps.clientIp(req))) return deps.sendJson(res, 429, { error: "Too many requests. Try again in a minute." });
    const parts = requestUrl.pathname.split("/").filter(Boolean);
    try {
      const row = await homepageRow();
      if (parts.length === 3) {
        return deps.sendJson(res, 200, {
          configured: true,
          video: publicHomepageVideo(row, deps.siteUrl())
        });
      }
      if (!row) return deps.sendJson(res, 404, { error: "No homepage video is set." });
      if (parts.length === 4 && parts[3] === "media") {
        if (row.source_type === "upload") {
          const target = await signPlayback(row.storage_path, 10 * 60);
          if (!target) return deps.sendJson(res, 404, { error: "That video is not available." });
          res.writeHead(302, { Location: target, "Cache-Control": "no-store", "X-Content-Type-Options": "nosniff" });
          res.end();
          return;
        }
        const parsed = parseExternalVideo(row.external_url);
        if (parsed.error) return deps.sendJson(res, 404, { error: "That video is not available." });
        res.writeHead(302, { Location: parsed.embedUrl, "Cache-Control": "no-store" });
        res.end();
        return;
      }
      if (parts.length === 4 && parts[3] === "poster") {
        let target = "";
        if (row.thumbnail_path) target = await signPlayback(row.thumbnail_path, 10 * 60);
        if (!target) target = safePosterUrl(row.poster_url) || "";
        if (!target && row.source_type === "youtube") {
          const parsed = parseExternalVideo(row.external_url);
          target = parsed.posterUrl || "";
        }
        if (!target) return deps.sendJson(res, 404, { error: "No cover image is set." });
        res.writeHead(302, { Location: target, "Cache-Control": "no-store" });
        res.end();
        return;
      }
      return deps.sendJson(res, 404, { error: "Not found" });
    } catch (error) {
      if (missingRelation(error)) return deps.sendJson(res, 200, { configured: false, video: null });
      console.error("Homepage video request failed:", error.detail || error.message);
      return deps.sendJson(res, 500, { error: "The homepage video could not be loaded." });
    }
  }

  return { handleAdmin, handleMember, handlePublic };
}

module.exports = {
  COURSE_MODULES,
  COURSE_VIDEO_BUCKET,
  parseExternalVideo,
  parseDuration,
  formatDuration,
  courseVideoMaxBytes,
  formatByteLimit,
  publicHomepageVideo,
  safePosterUrl,
  createCourseVideoApi
};
