const GRAPH_API_VERSION = process.env.GRAPH_API_VERSION || "v26.0";

function validateTemplateRequest({ businessAccountId, accessToken }) {
  if (typeof businessAccountId !== "string" || !/^\d{5,32}$/.test(businessAccountId)) {
    throw new Error("A valid WhatsApp Business Account ID is required.");
  }
  if (typeof accessToken !== "string" || accessToken.length < 20 || accessToken.length > 8192) {
    throw new Error("A valid WhatsApp access token is required.");
  }
}

async function listWhatsAppTemplates({ businessAccountId, accessToken }, options = {}) {
  validateTemplateRequest({ businessAccountId, accessToken });
  const fetchImpl = options.fetch || globalThis.fetch;
  if (typeof fetchImpl !== "function") throw new Error("HTTP fetch is unavailable.");
  const version = options.graphApiVersion || GRAPH_API_VERSION;
  if (!/^v\d+\.\d+$/.test(version)) throw new Error("Graph API version is invalid.");
  const url = new URL(`https://graph.facebook.com/${version}/${businessAccountId}/message_templates`);
  url.searchParams.set("fields", "id,name,status,category,language,components");
  url.searchParams.set("limit", "100");
  const response = await fetchImpl(url, {
    method: "GET",
    headers: { Authorization: `Bearer ${accessToken}` }
  });
  const payload = await response.json().catch(() => ({}));
  if (!response.ok) {
    const error = new Error("WhatsApp templates could not be loaded from Meta.");
    error.statusCode = response.status === 401 || response.status === 403 ? 502 : 502;
    error.metaCode = payload?.error?.code;
    throw error;
  }
  if (!Array.isArray(payload.data)) throw new Error("Meta returned an invalid templates response.");
  return payload.data.filter(item => item && typeof item.id === "string" &&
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

module.exports = { validateTemplateRequest, listWhatsAppTemplates };
