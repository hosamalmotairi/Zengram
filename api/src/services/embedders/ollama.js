import fetchWithTimeout from '../fetch-with-timeout.js';

// A local daemon answers /api/tags in single-digit milliseconds; anything slower
// than this is indistinguishable from down for health-check purposes.
const PING_TIMEOUT_MS = 2000;

// Ollama reports tagged names ("bge-m3:latest") while OLLAMA_MODEL is usually
// written bare ("bge-m3"). Treat an untagged name as its ":latest" tag on both
// sides so a correctly-installed model is never reported missing.
export function modelMatches(installedName, configuredModel) {
  const withTag = (n) => (n.includes(':') ? n : `${n}:latest`);
  return withTag(installedName) === withTag(configuredModel);
}

export class OllamaEmbedder {
  constructor() {
    this.model = process.env.OLLAMA_MODEL || 'nomic-embed-text';
    this.baseUrl = process.env.OLLAMA_URL || 'http://localhost:11434';
    this.dimensions = null;
  }

  // Auto-detect dimensions by running a test embedding
  async init() {
    const test = await this.embed('dimension detection');
    this.dimensions = test.length;
  }

  async embed(text) {
    const response = await fetchWithTimeout(`${this.baseUrl}/api/embed`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({
        model: this.model,
        input: text,
      }),
    }, 120000);

    if (!response.ok) {
      const body = await response.text();
      throw new Error(`Ollama embed error: ${response.status} ${body}`);
    }

    const data = await response.json();
    // Ollama returns { embeddings: [[...]] } for single input
    if (!Array.isArray(data?.embeddings?.[0])) {
      throw new Error(`Ollama embed returned unexpected shape: ${JSON.stringify(data).slice(0, 200)}`);
    }
    return data.embeddings[0];
  }

  // Liveness probe for /health. Deliberately uses /api/tags rather than a real
  // embed: listing models never pulls a cold model into memory, so a warm-up
  // that legitimately takes seconds can't be misreported as "down". It still
  // catches both failure modes seen in practice — daemon not running, and the
  // configured model missing from the host.
  async ping() {
    let response;
    try {
      response = await fetchWithTimeout(`${this.baseUrl}/api/tags`, {}, PING_TIMEOUT_MS);
    } catch (err) {
      // A bare fetch rejection is just "fetch failed"; the URL and the socket-level
      // cause are what actually tell you the daemon is not running.
      const cause = err?.cause?.code || err?.cause?.message || err?.message;
      throw new Error(`Ollama unreachable at ${this.baseUrl}: ${cause}`);
    }
    if (!response.ok) {
      throw new Error(`Ollama unreachable at ${this.baseUrl}: HTTP ${response.status}`);
    }
    const data = await response.json();
    const installed = (data?.models || []).map((m) => m?.name).filter(Boolean);
    if (!installed.some((name) => modelMatches(name, this.model))) {
      throw new Error(`Ollama model "${this.model}" not installed (have: ${installed.join(', ') || 'none'})`);
    }
  }

  getDimensions() {
    return this.dimensions;
  }
}
