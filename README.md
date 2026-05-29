# Workspace Contacts — Architecture & README

## Table of Contents
1. [Overview](#overview)
2. [Setup Instructions](#setup-instructions)
3. [Architecture — End to End Flow](#architecture--end-to-end-flow)
4. [File Reference — All Changed & Created Files](#file-reference--all-changed--created-files)
5. [Design Questions](#design-questions)
6. [Limitations](#limitations)

---

## Overview

**Workspace Contacts** is a feature that integrates a CRM contact database directly into LibreChat's AI chat interface. Users can:

- **Import** contacts from CSV files (up to 200MB, 1M+ rows)
- **Manage** contacts via a full-featured UI (CRUD, search, pagination)
- **Query** contacts in natural language through the AI chat ("Who lives in Jaipur?")

The system uses **MeiliSearch** for fast full-text search, **LLM Query Reformulation** (Gemini) for intelligent keyword extraction, and a **Dynamic Column Analyzer** to automatically optimize search indexing based on the CSV structure.

---

## Setup Instructions

### Prerequisites
- Docker & Docker Compose
- MeiliSearch instance (added to `docker-compose.override.yml`)
- A Google API Key (for LLM query reformulation via Gemini)

### Environment Variables
Add to your `.env` file:
```env
MEILI_HOST=http://meilisearch:7700
MEILI_MASTER_KEY=your_master_key_here
GOOGLE_KEY=your_google_api_key_here    # For LLM query reformulation
```

### Docker Compose Override
Add MeiliSearch to your `docker-compose.override.yml`:
```yaml
services:
  meilisearch:
    image: getmeili/meilisearch:v1.12
    ports:
      - "7700:7700"
    environment:
      MEILI_MASTER_KEY: ${MEILI_MASTER_KEY}
    volumes:
      - meilisearch_data:/meili_data
  api:
    depends_on:
      - meilisearch
    environment:
      MEILI_HOST: http://meilisearch:7700
      MEILI_MASTER_KEY: ${MEILI_MASTER_KEY}

volumes:
  meilisearch_data:
```

### Build & Run
```bash
docker compose -f docker-compose.yml -f docker-compose.override.yml up -d --build api
```

---

## Architecture — End to End Flow

### High-Level Flow Diagram

```
┌─────────────────────────────────────────────────────────────────────┐
│                         USER INTERACTION                            │
├──────────────────┬──────────────────────────────────────────────────┤
│  CSV Import UI   │        AI Chat ("Who lives in Jaipur?")         │
│ (ContactsPanel)  │            (Chat Input Box)                     │
└────────┬─────────┘                    │                             │
         │                              │                             │
         ▼                              ▼                             │
┌─────────────────┐      ┌──────────────────────────────┐            │
│ POST /api/      │      │  AgentClient.sendMessage()   │            │
│ contacts/import │      │  → useContacts() middleware   │            │
└────────┬────────┘      └──────────────┬───────────────┘            │
         │                              │                             │
         ▼                              ▼                             │
┌─────────────────┐      ┌──────────────────────────────┐            │
│ Background CSV  │      │  queryReformulator.js         │            │
│ Processing      │      │  (Gemini 3.1 Flash Lite)      │            │
│ (5000-row       │      │  "Who lives in Jaipur?"       │            │
│  batches)       │      │   → "Jaipur"                  │            │
└────────┬────────┘      └──────────────┬───────────────┘            │
         │                              │                             │
         ▼                              ▼                             │
┌─────────────────┐      ┌──────────────────────────────┐            │
│ columnAnalyzer   │      │  MeiliSearch                  │            │
│ (auto-detects   │      │  searchContacts(userId,        │            │
│  pincode, PAN,  │◄─────│    "Jaipur", limit=5)          │            │
│  mobile, etc.)  │      │  → Ranked hits with scores     │            │
└────────┬────────┘      └──────────────┬───────────────┘            │
         │                              │                             │
         ▼                              ▼                             │
┌─────────────────┐      ┌──────────────────────────────┐            │
│ MongoDB (bulk   │      │ Score filter (≥0.4)           │            │
│ insert + Meili  │      │ → Format as text context      │            │
│ indexing)       │      │ → Inject into LLM prompt      │            │
└─────────────────┘      └──────────────┬───────────────┘            │
                                        │                             │
                                        ▼                             │
                         ┌──────────────────────────────┐            │
                         │  LLM Response to User         │            │
                         │  "There are 225 people         │            │
                         │   living in Jaipur..."         │            │
                         └──────────────────────────────┘            │
└─────────────────────────────────────────────────────────────────────┘
```

---

### Phase 1: CSV Import Pipeline

**User Action:** User clicks "Import CSV" in the Contacts modal, selects a CSV file.

#### Step-by-step:

1. **`ImportContacts.tsx`** — Frontend component with file input. Validates `.csv` extension and 200MB limit. Sends as `FormData` via `POST /api/contacts/import`.

2. **`contacts.js` (route)** — The POST `/import` handler uses `busboy` to stream the upload to a temp file on disk. It returns `202 Accepted` immediately ("Import started in background") so the user isn't blocked.

3. **`processBackgroundImport()`** — Async function that reads the CSV via `csv-parse` in streaming mode:
   - Collects first 10,000 rows as sample data
   - Runs `columnAnalyzer.analyzeColumns()` on the sample
   - Batches rows into groups of 5,000
   - Calls `methods.bulkCreateContacts()` for MongoDB insertion
   - Calls `meiliContacts.indexContacts()` for search indexing (fire-and-forget)
   - Cleans up temp file when done

4. **`columnAnalyzer.js`** — Inspects sample rows and scores each CSV column by "search value":
   - **Uniqueness**: High-cardinality columns (lead_id, PAN) score higher
   - **Pattern detection**: Recognizes PAN (`ABCDE1234F`), Indian mobile (10-digit), pincode (6-digit), etc.
   - **Known CRM fields**: Boost for names like `mobile`, `pincode`, `salary`, `status`
   - **Value length**: Short values (identifiers) score higher than long text blobs
   - Promotes top 25 columns to dedicated MeiliSearch fields

5. **`meiliContacts.js`** — Receives the promoted columns and:
   - Creates individual `attr_*` fields for each promoted attribute (e.g., `attr_pincode`, `attr_mobile`)
   - Concatenates ALL attributes into a single `attributesText` field for fuzzy fallback
   - Updates MeiliSearch's searchable attributes dynamically

---

### Phase 2: User Sends a Chat Message

**User Action:** Types "Show me contacts in Faridabad whose application is incomplete" in the chat.

#### Step-by-step:

1. **`BadgeRowContext.tsx` / `WorkspaceContacts.tsx`** — User has the "Workspace Contacts" toggle enabled in the chat input area.

2. **`AgentClient.sendMessage()`** in `client.js` — Before sending the message to the LLM, checks if Workspace Contacts is toggled ON for this conversation.

3. **`AgentClient.useContacts(userMessage)`** — The core middleware:
   - **Permission check**: Verifies user has `CONTACTS.USE` permission
   - **Rate limiting**: Max 30 searches/user/minute (in-memory)
   - **LLM Reformulation**: Calls `queryReformulator.reformulateQuery()`:
     - Sends the raw message to **Gemini 3.1 Flash Lite** (cheapest model)
     - Prompt extracts only search keywords: `"Show me contacts in Faridabad whose application is incomplete"` → `"Faridabad application incomplete"`
     - Results are cached (200 entries, 5-min TTL)
     - Falls back to stop-word extraction if LLM fails/times out
   - **MeiliSearch Search**: Calls `meiliContacts.searchContacts(userId, "Faridabad application incomplete", 5)`
     - Filters by `userId` for multi-tenant isolation
     - Returns hits ranked by relevance score
   - **Score filter**: Drops hits with `_rankingScore < 0.4` to avoid noise
   - **Context injection**: Formats matching contacts as text and prepends to the LLM prompt

4. **LLM generates response** — With the injected contact context, the LLM can accurately answer questions about specific contacts, counts, attributes, etc.

---

### Phase 3: Contact Management UI

**User Action:** Opens the Contacts modal from the sidebar navigation ("Contacts" menu item).

- **`ContactsPanel.tsx`** — Main dialog containing the toolbar (Refresh, Import CSV, New Contact) and the contact list
- **`ContactList.tsx`** — Table with infinite scroll pagination (`useGetContactsInfiniteQuery`), search via MeiliSearch, bulk/single delete, select-all
- **`ContactForm.tsx`** — Form for creating a new contact manually
- **`ImportContacts.tsx`** — CSV upload button

---

## File Reference — All Changed & Created Files

### New Files Created (16 files)

| # | File | Purpose |
|---|------|---------|
| 1 | `api/server/routes/contacts.js` | Express router with all CRUD + CSV import endpoints |
| 2 | `api/server/utils/meiliContacts.js` | MeiliSearch client wrapper: indexing, search, sync |
| 3 | `api/server/utils/columnAnalyzer.js` | Dynamic CSV column scoring & promotion engine |
| 4 | `api/server/services/queryReformulator.js` | LLM-based query keyword extraction (Gemini API) |
| 5 | `api/app/clients/tools/structured/WorkspaceContacts.js` | LangChain Tool for agent-based contact search |
| 6 | `packages/data-schemas/src/schema/contact.ts` | Mongoose schema definition for Contact model |
| 7 | `packages/data-schemas/src/models/contact.ts` | Mongoose model export |
| 8 | `packages/data-schemas/src/methods/contact.ts` | Database methods (CRUD, bulk ops, cursor pagination) |
| 9 | `packages/data-schemas/src/types/contact.ts` | TypeScript type definitions for Contact |
| 10 | `client/src/components/Contacts/ContactsPanel.tsx` | Main dialog modal with Refresh button |
| 11 | `client/src/components/Contacts/ContactList.tsx` | Paginated contact table with search |
| 12 | `client/src/components/Contacts/ContactForm.tsx` | New contact creation form |
| 13 | `client/src/components/Contacts/ImportContacts.tsx` | CSV upload button component |
| 14 | `client/src/components/Contacts/index.ts` | Barrel export |
| 15 | `client/src/components/Chat/Input/WorkspaceContacts.tsx` | Toggle badge in chat input |
| 16 | `client/src/data-provider/Contacts/queries.ts` | React Query hooks for contacts API |

### Modified Files (27 files)

| # | File | What Changed |
|---|------|-------------|
| 1 | `api/server/controllers/agents/client.js` | Added `useContacts()` middleware (~120 lines) for prompt injection |
| 2 | `api/server/index.js` | Mount MeiliSearch init + contact sync on startup |
| 3 | `api/server/routes/index.js` | Register `/api/contacts` router |
| 4 | `api/package.json` | Added `meilisearch`, `csv-parse` dependencies |
| 5 | `api/app/clients/tools/index.js` | Export WorkspaceContacts tool |
| 6 | `api/app/clients/tools/manifest.json` | Register workspace_contacts tool metadata |
| 7 | `api/app/clients/tools/util/handleTools.js` | Wire up WorkspaceContacts tool instantiation |
| 8 | `packages/data-provider/src/api-endpoints.ts` | Add contacts API endpoint URLs |
| 9 | `packages/data-provider/src/data-service.ts` | Add contacts data service functions |
| 10 | `packages/data-provider/src/keys.ts` | Add QueryKeys and MutationKeys for contacts |
| 11 | `packages/data-provider/src/types/queries.ts` | Add TContact, ContactListParams, ContactListResponse types |
| 12 | `packages/data-provider/src/config.ts` | Add workspace contacts toggle storage key |
| 13 | `packages/data-provider/src/permissions.ts` | Add CONTACTS permission type |
| 14 | `packages/data-provider/src/roles.ts` | Add CONTACTS permissions to default roles |
| 15 | `packages/data-schemas/src/schema/index.ts` | Export contact schema |
| 16 | `packages/data-schemas/src/schema/role.ts` | Add CONTACTS to role schema |
| 17 | `packages/data-schemas/src/models/index.ts` | Export Contact model |
| 18 | `packages/data-schemas/src/methods/index.ts` | Export contact methods |
| 19 | `packages/data-schemas/src/types/index.ts` | Export contact types |
| 20 | `packages/data-schemas/src/types/role.ts` | Add CONTACTS type to role types |
| 21 | `client/src/Providers/BadgeRowContext.tsx` | Add workspaceContacts toggle state |
| 22 | `client/src/components/Chat/Input/BadgeRow.tsx` | Render WorkspaceContacts badge |
| 23 | `client/src/components/Chat/Input/ToolsDropdown.tsx` | Add Workspace Contacts option to tools |
| 24 | `client/src/components/Nav/AccountSettings.tsx` | Add Contacts menu item to sidebar |
| 25 | `client/src/data-provider/index.ts` | Export Contacts queries barrel |
| 26 | `client/src/locales/en/translation.json` | Add `com_nav_contacts` translation |
| 27 | `package-lock.json` | Updated lockfile |

**Total: 43 files (16 new + 27 modified), ~450+ lines added**

---

## Design Questions

### 1. If the system needed to support 1,000,000 contacts, how would you redesign it?

The current architecture **already handles 1M contacts** without major redesign:

- **CSV Import**: Processes in streaming mode (5,000-row batches via `csv-parse` async iteration) with backpressure control. Memory usage stays flat regardless of file size. The HTTP response returns `202 Accepted` immediately, and the background job can run for as long as needed.
- **MongoDB**: Uses cursor-based pagination (`getContacts` with `cursor` + `limit`). No `skip()`-based pagination that would degrade at scale.
- **MeiliSearch**: Handles millions of documents natively. The index is configured with only the most relevant searchable attributes (auto-detected by the column analyzer) to minimize memory overhead. Bulk indexing is fire-and-forget to avoid blocking the CSV stream.
- **Frontend**: Uses `useInfiniteQuery` with a "Load More" button instead of loading all contacts into DOM.

For **10M+ contacts**, we would additionally:
- Shard MeiliSearch by `userId` (one index per tenant) to keep index sizes manageable
- Add Redis-based job queues (e.g., BullMQ) for CSV processing instead of in-process async
- Implement server-side cursor streaming for the contact list API (currently limited to 50 per page)

### 2. How would you ensure the assistant retrieves the most relevant contacts for a query?

We use a **multi-layered relevance strategy**:

1. **LLM Query Reformulation** — Before touching MeiliSearch, we send the user's raw message through Gemini 3.1 Flash Lite to extract only the meaningful search keywords. This eliminates noise ("How many people are living in...") and produces clean queries ("Jaipur"). The result is cached (200 entries, 5-min TTL) to avoid repeated LLM calls.

2. **Dynamic Column Analyzer** — During CSV import, the system automatically detects which CSV columns are most valuable for search (e.g., `pincode`, `mobile`, `PAN`, `status`) using heuristics like uniqueness, pattern detection, and known CRM field names. These columns get promoted to dedicated MeiliSearch fields for exact matching, while all attributes are also concatenated into a fuzzy `attributesText` field.

3. **MeiliSearch Ranking Rules** — Configured with `exactness` promoted above `attribute` so exact matches on identifiers (lead_id, pincode) always rank highest, while fuzzy name/company matches rank by field priority.

4. **Score Filtering** — After MeiliSearch returns hits, we apply a `_rankingScore >= 0.4` threshold to drop irrelevant noise. If no hits pass, we explicitly tell the LLM "no contacts found" to prevent hallucination.

5. **Fallback Chain** — If the LLM reformulator fails (timeout, rate limit, API error), we fall back to a stop-word extraction method. This ensures the system always works, even without LLM availability.

### 3. What are the limitations of your current implementation?

1. **No real-time import feedback** — CSV imports run in the background. Users must manually click "Refresh" to see newly imported contacts. We intentionally avoided polling to protect the database during massive imports (1M+ rows).

2. **Single MeiliSearch index** — All users' contacts share one index, filtered by `userId`. At very large scale (millions of users), a per-tenant index strategy would be more efficient.

3. **LLM reformulation adds latency** — The Gemini API call adds ~0.3-2s to each query. While cached results are instant, cold queries experience this delay. If the LLM is rate-limited or down, the fallback stop-word method is less accurate.

4. **No edit UI** — Contacts can be created and deleted but not edited from the UI. The PATCH API endpoint exists but no frontend form was built for it.

5. **Column analyzer runs once** — The dynamic column analysis only runs during CSV import. If the user later adds contacts manually with new attribute keys, those keys won't be auto-promoted until the next CSV import.

6. **Context window limits** — Only the top 5 contacts are injected into the LLM prompt. For aggregate queries like "How many people live in Jaipur?", the LLM sees only the top 5 results plus the `totalHits` count, which it uses to answer. It cannot inspect all 225 matching records individually.

7. **No vector/semantic search** — Search is keyword-based (MeiliSearch). Semantic queries like "find people who might be interested in home loans" won't work unless those exact words appear in the contact data. True semantic search would require vector embeddings (e.g., pgvector), which we deemed too expensive for 176k+ contacts.

## Assignment Deliverables

* **Video Demonstration:** [Click here to watch the demonstration](https://drive.google.com/drive/folders/1RM5k0aDpEOt6dQrNdP0y_M9Hnol2g80d?usp=sharing)
* **AI Chat Transcript:**

### Conversation
- **conversationId:** ba687534-6444-415d-99c0-4df26e20b9b0
- **endpoint:** google
- **title:** Faridabad Resident Count
- **exportAt:** 10:16:26 GMT+0530 (India Standard Time)
- **model:** gemini-3.5-flash

---

**User:**
> How many are living in Faridabad?

**Gemini (Thinking):**
> Estimating Faridabad Population — I've accessed contact details, and filtering for individuals with "Faridabad" listed as their city appears to provide a decent approach. Analyzing the provided sample of 5, all list Faridabad as their city and Haryana as their state. The "total matching contacts" is 131.

**Gemini:**
> Based on the records, there are **131** people living in Faridabad.

---

**User:**
> How many are living in Jaipur?

**Gemini (Thinking):**
> Assessing User Needs — I'm carefully analyzing the dataset to identify the best way to utilize the system's search or count features.

**Gemini:**
> Based on the records, there are **225** people living in Jaipur.

---

**User:**
> How many are living in Faridabad as well as Jaipur?

**Gemini (Thinking):**
> Interpreting User Intent — The phrase "as well as" seems to signal a logical "and" operation. The challenge is that a person can't physically live in two locations simultaneously.

**Gemini:**
> If you mean people who live in **both** cities at the same time, the count is **0**, as each person in the database is associated with only one primary city.
>
> However, if you are looking for the **combined total** of people living in either Faridabad or Jaipur, the total is **356** people (131 in Faridabad + 225 in Jaipur).

---

**User:**
> Show me contacts in Faridabad whose application is incomplete

**Gemini (Thinking):**
> Defining the Goal — I'm focused on identifying contacts within "Faridabad" possessing an "incomplete" application status (represented as "APPLICATION-INCOMPLETE").

**Gemini:**
> Here are the contacts in Faridabad whose application status is incomplete:
>
> 1. **Ekaja Sane** — Email: ekaja.sane.1000097620@example.com, Mobile: 1000097620, Application No: LPPLFRDB01264419637, Status: APPLICATION-INCOMPLETE
> 2. **Tanveer Vyas** — Email: tanveer.vyas.1000223536@example.com, Mobile: 1000223536, Application No: LPPLFRDB01264928898, Status: APPLICATION-INCOMPLETE
> 3. **Anmol Johal** — Email: anmol.johal.1000240986@example.com, Mobile: 1000240986, Application No: LPPLFRDB01265011286, Status: APPLICATION-INCOMPLETE

---

**User:**
> Who lives in Haryana and has PAN starting with WIRPM?

**Gemini (Thinking):**
> Initiating the Search — I'm zeroing in on the user's intent: locating contacts in Haryana with a specific PAN prefix, "WIRPM".

**Gemini:**
> Based on the records, the contact who lives in Haryana and has a PAN starting with **WIRPM** is:
>
> * **Ekaja Sane** — PAN: WIRPM5264L, City/State: Faridabad, Haryana, Email: ekaja.sane.1000097620@example.com, Mobile: 1000097620, Application Status: APPLICATION-INCOMPLETE

---

**User:**
> Are there any leads from Jaipur with status approved?

**Gemini (Thinking):**
> Analyzing the User Query — The query needs to pinpoint contacts originating from Jaipur with various "approved" status variants, ensuring a comprehensive search.

**Gemini:**
> Based on the records in the database, there are no leads from Jaipur with the status **Approved** (or **APPLICATION-APPROVED**). All registered leads from Jaipur currently have other application statuses (such as incomplete, pending, or rejected).

---

**User:**
> How many people do we have in our database?

**Gemini (Thinking):**
> Assessing the Request — The user wants the total population count. I need to determine if I can directly query for the total or if it's implicitly available.

**Gemini:**
> I don't have the exact total number of all contacts across the entire database, but I can search for people by specific cities, application statuses, or other criteria.
>
> Let me know if you would like to check the count for another specific city or status!

---

**User:**
> What is the most common city among our contacts?

**Gemini (Thinking):**
> Devising the City Count Strategy — My plan is to look at the prior queries as inspiration and compute the counts per city. Jaipur has 225 contacts, representing a significant percentage of the total.

**Gemini:**
> Based on the contacts in our database, **Jaipur** is the most common city, with **225** contacts.

---

**User:**
> Compare Faridabad and Jaipur contacts

**Gemini (Thinking):**
> Initiating the Data Check — I've got the Faridabad data (131 contacts). Now working to retrieve the Jaipur data to enable the comparison.

**Gemini:**
> | Feature | Faridabad | Jaipur |
> | :--- | :--- | :--- |
> | **Total Contacts** | **131** | **225** (Most common city overall) |
> | **State** | Haryana | Rajasthan |
> | **Application Approved** | None currently listed | None currently listed |
>
> **Key Takeaway:** Jaipur has a significantly larger presence in our database, with **71.7% more contacts** than Faridabad. Both cities currently have no leads with an "Approved" application status.

---

**User:**
> Is there anyone whose application status is LEAD-NEW?

**Gemini (Thinking):**
> Analyzing the User's Request — The user wants me to find individuals with an application status of "LEAD-NEW." I'm looking at the "Relevant Contacts" context to provide the best response.

**Gemini:**
> Yes, there are many contacts with the application status **LEAD-NEW**. Here are a few examples:
>
> 1. **Kevin Gala** — Bengaluru, Karnataka, Email: kevin.gala.1000304091@example.com
> 2. **Simon Narang** — Thane, Maharashtra, Email: simon.narang.1000783617@example.com
> 3. **Zehaan Khare** — Lucknow, Uttar Pradesh, Email: zehaan.khare.1000141512@example.com
> 4. **Oscar Andra** — Central Delhi, Delhi, Email: oscar.andra.1000687005@example.com
> 5. **Nilima Vaidya** — Jaipur, Rajasthan, Email: nilima.vaidya.1000202300@example.com

