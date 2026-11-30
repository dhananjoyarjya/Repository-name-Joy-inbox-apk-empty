const GRAPH_API_VERSION = process.env.GRAPH_API_VERSION || "v26.0";
const MAX_TEMPLATE_PAGES = 10;

function validateTemplateRequest({ businessAccountId, accessToken }) {
  if (typeof businessAccountId !== "string" || !/^\d{5,32}$/.test(businessAccountId)) {
    throw new Error("A valid WhatsApp Business Account ID is required.");
  }
  if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 8192) {
    throw new Error("A valid WhatsApp access token is required.");
  }
}

function normalizeTemplates(items) {
  return items.filter(item => item && typeof item.id === "string" &&
    typeof item.name === "string" && typeof item.status === "string")
    .map(item => ({
      id: item.id,
      name: item.name,
      status: item.status,
      category: typeof item.category === "string" ? item.category : null,
      language: typeof item.language === "string" ? item.language : null,
      components: Array.isArray(item.components) ? item.components : []
    }));
}

function validateNextPageUrl(value, businessAccountId, version) {
  let next;
  try { next = new URL(value); } catch { throw new Error("Meta returned an invalid templates pagination URL."); }
  const expectedPath = "/" + version + "/" + businessAccountId + "/message_templates";
  if (next.protocol !== "https:" || next.hostname !== "graph.facebook.com" ||
      next.port || next.username || next.password || next.pathname !== expectedPath) {
    throw new Error("Meta returned an unsafe templates pagination URL.");
  }
  return next;
}

async function listWhatsAppTemplates({ businessAccountId, accessToken }, options = {}) {
  validateTemplateRequest({ businessAccountId, accessToken });
  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("HTTP fetch is unavailable.");
  const version = options.graphApiVersion || GRAPH_API_VERSION;
  if (!/^v\d+\.\d+$/.test(version)) throw new Error("Graph API version is invalid.");
  let nextUrl = new URL("https://graph.facebook.com/" + version + "/" + businessAccountId + "/message_templates");
  nextUrl.searchParams.set("fields", "id,name,status,category,language,components");
  nextUrl.searchParams.set("limit", "100");
  const visited = new Set();
  const templatesById = new Map();

  for (let page = 0; nextUrl && page < MAX_TEMPLATE_PAGES; page += 1) {
    const currentUrl = nextUrl.toString();
    if (visited.has(currentUrl)) break;
    visited.add(currentUrl);
    const response = await fetchImpl(nextUrl, {
      method: "GET",
      headers: { Authorization: "Bearer " + accessToken }
    });
    const payload = await response.json().catch(() => ({}));
    if (!response.ok) {
      const error = new Error("WhatsApp templates could not be loaded from Meta.");
      error.statusCode = 502;
      error.metaCode = payload?.error?.code;
      throw error;
    }
    if (!Array.isArray(payload.data)) throw new Error("Meta returned an invalid templates response.");
    for (const template of normalizeTemplates(payload.data)) templatesById.set(template.id, template);
    const next = payload?.paging?.next;
    nextUrl = typeof next === "string" && next.length
      ? validateNextPageUrl(next, businessAccountId, version)
      : null;
  }
  return [...templatesById.values()];
}

module.exports = { validateTemplateRequest, listWhatsAppTemplates };
