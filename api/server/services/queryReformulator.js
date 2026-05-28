const { logger } = require('@librechat/data-schemas');

const REFORMULATION_PROMPT = `You are a query reformulator for a CRM contact search engine (MeiliSearch).
Your ONLY job: extract the core search keywords from the user's conversational message.
Remove ALL conversational filler words (who, what, how, many, lives, works, in, at, from, etc.).
Return ONLY the space-separated keywords that should be sent to the search engine.
Do NOT add any explanation, quotes, or formatting. Just the raw keywords.

Examples:
User: "Is there anyone working as a software engineer based out of Bangalore or Faridabad?"
Output: software engineer Bangalore Faridabad

User: "Who lives in Jaipur and has pincode 560078?"
Output: Jaipur 560078

User: "Show me leads with status approved"
Output: status approved

User: "How many people are living in Faridabad?"
Output: Faridabad

User: "Tell me about Ekaja Sane"
Output: Ekaja Sane

User: "What is the application status of contacts in Haryana?"
Output: application status Haryana

User: "Find everyone whose PAN starts with WIRPM"
Output: WIRPM

User: "Who has lead ID 264419637?"
Output: 264419637`;

/**
 * In-memory LRU-ish cache for reformulated queries.
 * Key: raw user message, Value: { result, timestamp }
 */
const reformulationCache = new Map();
const CACHE_MAX_SIZE = 200;
const CACHE_TTL_MS = 5 * 60 * 1000; // 5 minutes

/**
 * Evict expired entries and trim to max size.
 */
function pruneCache() {
  const now = Date.now();
  for (const [key, entry] of reformulationCache) {
    if (now - entry.timestamp > CACHE_TTL_MS) {
      reformulationCache.delete(key);
    }
  }
  // If still over max size, delete oldest entries
  if (reformulationCache.size > CACHE_MAX_SIZE) {
    const excess = reformulationCache.size - CACHE_MAX_SIZE;
    const keys = reformulationCache.keys();
    for (let i = 0; i < excess; i++) {
      reformulationCache.delete(keys.next().value);
    }
  }
}

/**
 * Calls the Gemini API directly via fetch to reformulate a user query
 * into clean CRM search keywords.
 *
 * Uses gemini-2.0-flash-lite (cheapest, fastest Gemini model).
 * Falls back to null on any failure so the caller can use the old stop-word method.
 *
 * @param {string} userMessage - The raw user message
 * @param {number} [timeoutMs=2000] - Timeout in milliseconds
 * @returns {Promise<string|null>} - Reformulated search terms, or null on failure
 */
async function reformulateQuery(userMessage, timeoutMs = 5000) {
  if (!userMessage || typeof userMessage !== 'string' || userMessage.trim().length === 0) {
    return null;
  }

  // Check cache first
  const cached = reformulationCache.get(userMessage);
  if (cached && Date.now() - cached.timestamp < CACHE_TTL_MS) {
    logger.debug(`[queryReformulator] Cache hit for: "${userMessage.substring(0, 60)}"`);
    return cached.result;
  }

  const apiKey = process.env.GOOGLE_KEY;
  if (!apiKey) {
    logger.warn('[queryReformulator] GOOGLE_KEY not configured, skipping reformulation');
    return null;
  }

  const model = 'gemini-3.1-flash-lite-preview';
  const url = `https://generativelanguage.googleapis.com/v1beta/models/${model}:generateContent?key=${apiKey}`;

  const requestBody = {
    contents: [
      {
        role: 'user',
        parts: [{ text: `${REFORMULATION_PROMPT}\n\nUser: "${userMessage}"\nOutput:` }],
      },
    ],
    generationConfig: {
      temperature: 0,
      maxOutputTokens: 100,
      topP: 1,
    },
  };

  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), timeoutMs);

  try {
    const response = await fetch(url, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(requestBody),
      signal: controller.signal,
    });

    clearTimeout(timeout);

    if (!response.ok) {
      const errorText = await response.text().catch(() => 'unknown');
      logger.warn(`[queryReformulator] API error ${response.status}: ${errorText.substring(0, 200)}`);
      return null;
    }

    const data = await response.json();
    const text = data?.candidates?.[0]?.content?.parts?.[0]?.text;

    if (!text || typeof text !== 'string') {
      logger.warn('[queryReformulator] No text in API response');
      return null;
    }

    // Clean: trim whitespace, remove quotes, collapse multiple spaces
    const cleaned = text.trim().replace(/^["']|["']$/g, '').replace(/\s+/g, ' ').trim();

    if (cleaned.length === 0 || cleaned.length > 500) {
      logger.warn(`[queryReformulator] Unexpected output length: ${cleaned.length}`);
      return null;
    }

    logger.info(`[queryReformulator] "${userMessage.substring(0, 60)}" → "${cleaned}"`);

    // Cache the result
    reformulationCache.set(userMessage, { result: cleaned, timestamp: Date.now() });
    pruneCache();

    return cleaned;
  } catch (error) {
    clearTimeout(timeout);
    if (error.name === 'AbortError') {
      logger.warn(`[queryReformulator] Timeout after ${timeoutMs}ms`);
    } else {
      logger.error('[queryReformulator] Error:', error.message);
    }
    return null;
  }
}

module.exports = { reformulateQuery };
