import { describe, it } from 'node:test';
import assert from 'node:assert/strict';
import http from 'node:http';
import { OllamaEmbedder, modelMatches } from '../src/services/embedders/ollama.js';

async function withEnv(values, fn) {
  const previous = {};
  for (const key of Object.keys(values)) {
    previous[key] = process.env[key];
    const value = values[key];
    if (value == null) {
      delete process.env[key];
    } else {
      process.env[key] = value;
    }
  }

  try {
    await fn();
  } finally {
    for (const [key, value] of Object.entries(previous)) {
      if (value == null) {
        delete process.env[key];
      } else {
        process.env[key] = value;
      }
    }
  }
}

// Minimal stand-in for `ollama serve`, so the probe is exercised over real HTTP
// rather than a stubbed fetch.
async function withFakeOllama(handler, fn) {
  const server = http.createServer(handler);
  await new Promise((resolve) => server.listen(0, '127.0.0.1', resolve));
  const url = `http://127.0.0.1:${server.address().port}`;
  try {
    await fn(url);
  } finally {
    await new Promise((resolve) => server.close(resolve));
  }
}

const tagsHandler = (models) => (req, res) => {
  res.writeHead(200, { 'Content-Type': 'application/json' });
  res.end(JSON.stringify({ models: models.map((name) => ({ name })) }));
};

describe('modelMatches', () => {
  it('treats an untagged name as its :latest tag', () => {
    assert.equal(modelMatches('bge-m3:latest', 'bge-m3'), true);
    assert.equal(modelMatches('bge-m3', 'bge-m3:latest'), true);
    assert.equal(modelMatches('bge-m3:latest', 'bge-m3:latest'), true);
  });

  it('does not match a different model or a different tag', () => {
    assert.equal(modelMatches('bge-m3:latest', 'nomic-embed-text'), false);
    assert.equal(modelMatches('qwen2.5:7b', 'qwen2.5:3b'), false);
    assert.equal(modelMatches('qwen2.5:7b', 'qwen2.5'), false);
  });
});

describe('OllamaEmbedder.ping', () => {
  it('resolves when the configured model is installed', async () => {
    await withFakeOllama(tagsHandler(['bge-m3:latest', 'qwen2.5:7b']), async (url) => {
      await withEnv({ OLLAMA_URL: url, OLLAMA_MODEL: 'bge-m3' }, async () => {
        await new OllamaEmbedder().ping();
      });
    });
  });

  it('rejects when the configured model is missing', async () => {
    await withFakeOllama(tagsHandler(['qwen2.5:7b']), async (url) => {
      await withEnv({ OLLAMA_URL: url, OLLAMA_MODEL: 'bge-m3' }, async () => {
        await assert.rejects(
          () => new OllamaEmbedder().ping(),
          /not installed/,
        );
      });
    });
  });

  it('rejects when the daemon returns an error status', async () => {
    const failing = (req, res) => {
      res.writeHead(500);
      res.end('boom');
    };
    await withFakeOllama(failing, async (url) => {
      await withEnv({ OLLAMA_URL: url, OLLAMA_MODEL: 'bge-m3' }, async () => {
        await assert.rejects(() => new OllamaEmbedder().ping(), /unreachable at .*: HTTP 500/);
      });
    });
  });

  // The regression this whole probe exists for: with the daemon gone, /health
  // used to keep reporting embeddings "up" off a boot-time flag.
  it('rejects when the daemon is not listening at all', async () => {
    let deadUrl;
    await withFakeOllama(tagsHandler([]), async (url) => {
      deadUrl = url;
    });
    await withEnv({ OLLAMA_URL: deadUrl, OLLAMA_MODEL: 'bge-m3' }, async () => {
      // The message must name the URL and the socket cause — "fetch failed"
      // alone is what made the original outage take so long to spot.
      await assert.rejects(
        () => new OllamaEmbedder().ping(),
        (err) => err.message.includes(`unreachable at ${deadUrl}`) && /ECONNREFUSED/.test(err.message),
      );
    });
  });
});
