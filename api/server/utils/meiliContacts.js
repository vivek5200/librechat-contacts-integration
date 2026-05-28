const { MeiliSearch } = require('meilisearch');
const { logger } = require('~/config');

// Initialize MeiliSearch client
const client = new MeiliSearch({
  host: process.env.MEILI_HOST || 'http://0.0.0.0:7700',
  apiKey: process.env.MEILI_MASTER_KEY,
});

const INDEX_NAME = 'contacts';

// Default promoted attributes — used as fallback when no column analysis
// has been performed (e.g., on first startup before any CSV import).
const DEFAULT_PROMOTED_ATTRS = new Set([
  'mobile', 'phone', 'pincode', 'zip', 'zipcode', 'zip_code',
  'city', 'state', 'country', 'district',
  'pan', 'aadhaar', 'aadhar',
  'lead_id', 'chat_id', 'application_status', 'status',
  'salary', 'income', 'amount',
  'product', 'plan', 'scheme',
  'source', 'channel', 'medium',
]);

// Active promoted columns — starts as default, gets replaced by analyzer results.
// This is a module-level mutable Set so that indexContacts() always uses the
// latest promoted set without needing to pass it through every call.
let activePromotedAttrs = new Set(DEFAULT_PROMOTED_ATTRS);

/**
 * Returns the currently active promoted attribute set.
 * @returns {Set<string>}
 */
function getPromotedAttrs() {
  return activePromotedAttrs;
}

// Hard cap on total promoted fields (defaults + analyzed combined).
// MeiliSearch supports up to 1000 searchable attributes, but keeping this
// low prevents unnecessary indexing overhead and memory usage.
const MAX_TOTAL_PROMOTED = 50;

// Concurrency lock: prevents parallel CSV imports from racing on
// updatePromotedAttrs(). The last call would silently overwrite the first.
// With this flag, concurrent calls are queued — second import waits.
let _isReconfiguring = false;

/**
 * Updates the promoted attribute set and reconfigures MeiliSearch's
 * searchable attributes to include the new promoted fields.
 *
 * Called after the column analyzer finishes inspecting a CSV import.
 *
 * NOTE on field consistency: every document in a MeiliSearch index should
 * have the same set of fields. After analysis, all contacts in the index
 * receive the same attr_* fields — documents without a particular attribute
 * simply have an empty string for that field. This is by design.
 *
 * @param {Set<string>} promotedColumns - New set of promoted column keys
 */
async function updatePromotedAttrs(promotedColumns) {
  if (!promotedColumns || promotedColumns.size === 0) {
    logger.warn('[MeiliSearch] updatePromotedAttrs called with empty set, keeping defaults');
    return;
  }

  // Concurrency guard: wait if another import is reconfiguring
  const maxWait = 30000;
  const start = Date.now();
  while (_isReconfiguring) {
    if (Date.now() - start > maxWait) {
      logger.warn('[MeiliSearch] updatePromotedAttrs timed out waiting for lock, proceeding anyway');
      break;
    }
    await new Promise(resolve => setTimeout(resolve, 200));
  }

  _isReconfiguring = true;

  try {
    // Merge with defaults so we never lose core CRM fields
    const merged = new Set([...DEFAULT_PROMOTED_ATTRS, ...promotedColumns]);

    // Enforce hard cap to prevent field explosion
    if (merged.size > MAX_TOTAL_PROMOTED) {
      logger.warn(`[MeiliSearch] Promoted set (${merged.size}) exceeds cap (${MAX_TOTAL_PROMOTED}), trimming`);
      const sorted = [...merged];
      const trimmed = new Set(sorted.slice(0, MAX_TOTAL_PROMOTED));
      activePromotedAttrs = trimmed;
    } else {
      activePromotedAttrs = merged;
    }

    // Rebuild searchable attributes dynamically
    const searchableAttrs = [
      'name',
      'email',
      'company',
      'role',
      // Promoted attrs sorted alphabetically for consistency
      ...[...activePromotedAttrs].sort().map(key => `attr_${key}`),
      'notes',
      'attributesText',
    ];

    const index = client.index(INDEX_NAME);
    const waitOptions = { timeOutMs: 30000 };

    const searchTask = await index.updateSearchableAttributes(searchableAttrs);
    await client.waitForTask(searchTask.taskUid, waitOptions);

    logger.info(`[MeiliSearch] Searchable attributes updated with ${activePromotedAttrs.size} promoted fields (cap: ${MAX_TOTAL_PROMOTED})`);
    logger.info('[MeiliSearch] Promoted:', [...activePromotedAttrs].sort().join(', '));
  } catch (error) {
    logger.error('[MeiliSearch] Failed to update searchable attributes', error);
  } finally {
    _isReconfiguring = false;
  }
}

async function ensureContactsIndex() {
  try {
    const index = client.index(INDEX_NAME);
    const waitOptions = { timeOutMs: 30000 };
    
    try {
      await index.getRawInfo();
    } catch (e) {
      if (e.code === 'index_not_found') {
        const createTask = await client.createIndex(INDEX_NAME, { primaryKey: 'id' });
        await client.waitForTask(createTask.taskUid, waitOptions);
      } else {
        throw e;
      }
    }

    // Initial searchable attributes using DEFAULT_PROMOTED_ATTRS.
    // These get dynamically updated by updatePromotedAttrs() after CSV analysis.
    const searchableAttrs = [
      'name',
      'email',
      'company',
      'role',
      ...[...DEFAULT_PROMOTED_ATTRS].sort().map(key => `attr_${key}`),
      'notes',
      'attributesText',
    ];

    const searchTask = await index.updateSearchableAttributes(searchableAttrs);
    await client.waitForTask(searchTask.taskUid, waitOptions);

    const filterTask = await index.updateFilterableAttributes(['userId']);
    await client.waitForTask(filterTask.taskUid, waitOptions);

    // Ranking rules:
    // - 'exactness' promoted above 'attribute' so exact matches on
    //   lead_id/pincode/mobile always rank highest regardless of field order
    // - 'attribute' still provides name > email > attributesText ordering
    const rankingTask = await index.updateRankingRules([
      'words',
      'typo',
      'proximity',
      'exactness',
      'attribute',
      'sort',
    ]);
    await client.waitForTask(rankingTask.taskUid, waitOptions);
    
    logger.info('[MeiliSearch] Contacts index configured successfully');
  } catch (error) {
    logger.error('[MeiliSearch] Failed to configure contacts index', error);
  }
}

async function indexContacts(contacts) {
  if (!contacts || contacts.length === 0) return;
  
  try {
    const index = client.index(INDEX_NAME);
    const promoted = activePromotedAttrs;

    const documents = contacts.map(c => {
      const doc = {
        id: c._id.toString(),
        userId: c.userId.toString(),
        name: c.name || '',
        company: c.company || '',
        role: c.role || '',
        email: c.email || '',
        notes: c.notes || '',
      };

      if (c.attributes) {
        const attrs = c.attributes instanceof Map ? Object.fromEntries(c.attributes) : c.attributes;
        const textParts = [];

        for (const [key, value] of Object.entries(attrs)) {
          if (value == null || value === '') continue;
          const strValue = String(value);
          const normalizedKey = key.toLowerCase().replace(/[^a-z0-9_]/g, '_');

          // Promoted keys get their own dedicated field for exact matching
          if (promoted.has(normalizedKey)) {
            doc[`attr_${normalizedKey}`] = strValue;
          }

          // ALL attributes go into attributesText for broad fuzzy matching
          textParts.push(`${key}: ${strValue}`);
        }

        doc.attributesText = textParts.join(', ');
      }

      return doc;
    });

    // Fire-and-forget: don't await waitForTask for bulk imports
    await index.addDocuments(documents);
  } catch (error) {
    logger.error('[MeiliSearch] Failed to index contacts', error);
  }
}

async function removeContact(contactId) {
  try {
    const index = client.index(INDEX_NAME);
    await index.deleteDocument(contactId.toString());
  } catch (error) {
    logger.error(`[MeiliSearch] Failed to remove contact ${contactId}`, error);
  }
}

async function removeMultipleContacts(contactIds) {
  if (!contactIds || contactIds.length === 0) return;
  try {
    const index = client.index(INDEX_NAME);
    await index.deleteDocuments(contactIds.map(id => id.toString()));
  } catch (error) {
    logger.error(`[MeiliSearch] Failed to remove multiple contacts`, error);
  }
}

async function removeAllContacts(userId) {
  try {
    const index = client.index(INDEX_NAME);
    const safeUserId = userId.toString().replace(/["\\]/g, '\\$&');
    
    // Use deleteDocuments with a filter to ensure ALL contacts are deleted, 
    // bypassing the 1000 maxTotalHits limit of search.
    await index.deleteDocuments({ filter: `userId = "${safeUserId}"` });
  } catch (error) {
    logger.error(`[MeiliSearch] Failed to remove all contacts for user ${userId}`, error);
  }
}

async function searchContacts(userId, query, limit = 20) {
  try {
    const index = client.index(INDEX_NAME);
    const safeUserId = userId.toString().replace(/["\\]/g, '\\$&');
    const searchParams = {
      filter: [`userId = "${safeUserId}"`],
      limit,
      matchingStrategy: 'all',
      showRankingScore: true,
    };
    
    const response = await index.search(query, searchParams);
    return { hits: response.hits, totalHits: response.estimatedTotalHits || response.hits.length };
  } catch (error) {
    logger.error('[MeiliSearch] Contact search failed', error);
    return { hits: [], totalHits: 0 };
  }
}

/**
 * Syncs all contacts from MongoDB into MeiliSearch.
 * Uses cursor-based streaming to avoid loading all contacts into memory at once.
 * Called on startup to ensure contacts created before MeiliSearch was integrated are indexed.
 */
async function syncAllContacts() {
  try {
    const mongoose = require('mongoose');
    const ContactModel = mongoose.models.Contact;
    if (!ContactModel) {
      logger.warn('[MeiliSearch] Contact model not available yet, skipping sync');
      return;
    }

    const totalCount = await ContactModel.countDocuments({});
    if (totalCount === 0) {
      logger.info('[MeiliSearch] No contacts found in MongoDB to sync');
      return;
    }

    logger.info(`[MeiliSearch] Syncing ${totalCount} contacts from MongoDB to MeiliSearch`);

    const BATCH_SIZE = 5000;
    let batch = [];
    let totalSynced = 0;
    const cursor = ContactModel.find({}).lean().cursor({ batchSize: BATCH_SIZE });

    for await (const doc of cursor) {
      batch.push(doc);
      if (batch.length >= BATCH_SIZE) {
        await indexContacts(batch);
        totalSynced += batch.length;
        batch = [];
        if (totalSynced % 50000 === 0) {
          logger.info(`[MeiliSearch] Sync progress: ${totalSynced}/${totalCount}`);
        }
      }
    }

    // Flush remaining
    if (batch.length > 0) {
      await indexContacts(batch);
      totalSynced += batch.length;
    }

    logger.info(`[MeiliSearch] Successfully synced ${totalSynced} contacts`);
  } catch (error) {
    logger.error('[MeiliSearch] Failed to sync contacts from MongoDB', error);
  }
}

module.exports = {
  ensureContactsIndex,
  updatePromotedAttrs,
  getPromotedAttrs,
  indexContacts,
  removeContact,
  removeMultipleContacts,
  removeAllContacts,
  searchContacts,
  syncAllContacts,
};
