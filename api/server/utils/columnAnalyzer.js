const { logger } = require('~/config');

/**
 * Dynamic CSV Column Analyzer
 *
 * Inspects a sample of CSV rows and ranks each column by "search value" —
 * how useful it would be as a dedicated MeiliSearch field vs. being buried
 * in attributesText.
 *
 * Runs once per CSV import (not per search). Overhead is minimal: scanning
 * the first N rows to compute statistics.
 *
 * Scoring criteria:
 * - Uniqueness: high-cardinality columns (lead_id, pan) score higher
 * - Pattern detection: known formats (PAN, mobile, pincode, email) get boosted
 * - Data type: numeric/alphanumeric identifiers score higher than long text
 * - Cardinality floor: columns with <3 distinct values (e.g., all "Yes") are penalized
 * - Known CRM fields: manually curated boost for common CRM column names
 */

// Maximum number of columns to promote (prevents MeiliSearch field explosion)
const MAX_PROMOTED = 25;

// Sample size for analysis — first N rows
const SAMPLE_SIZE = 10000;

// Known CRM field patterns that get a naming boost
const KNOWN_CRM_PATTERNS = {
  // Identifiers
  lead_id: 7, chat_id: 7, customer_id: 7, account_id: 7, employee_id: 7,
  application_id: 7, loan_id: 7, ticket_id: 7, order_id: 7, case_id: 7,
  // Contact
  mobile: 8, phone: 8, telephone: 8, cell: 8, whatsapp: 8,
  // Location
  pincode: 7, zip: 7, zipcode: 7, zip_code: 7, postal_code: 7,
  city: 6, state: 6, country: 6, district: 6, area: 5, locality: 5, address: 4,
  // Identity
  pan: 8, aadhaar: 8, aadhar: 8, ssn: 8, passport: 7,
  // Status/Category
  status: 6, application_status: 6, loan_status: 6, lead_status: 6,
  stage: 5, priority: 5, category: 5, type: 5,
  // Financial
  salary: 5, income: 5, amount: 5, loan_amount: 5, emi: 5,
  // Marketing
  source: 5, channel: 5, medium: 5, campaign: 5, utm_source: 5,
  // Product
  product: 5, plan: 5, scheme: 5,
};

// Regex patterns for common data formats
const DATA_PATTERNS = {
  pan: /^[A-Z]{5}[0-9]{4}[A-Z]$/,
  mobile_10: /^[6-9]\d{9}$/,
  mobile_intl: /^\+?\d{10,13}$/,
  pincode_india: /^\d{6}$/,
  zipcode_us: /^\d{5}(-\d{4})?$/,
  email: /^[^\s@]+@[^\s@]+\.[^\s@]+$/,
  numeric_id: /^\d{4,15}$/,
  date_iso: /^\d{4}-\d{2}-\d{2}/,
  boolean: /^(true|false|yes|no|y|n|0|1)$/i,
};

/**
 * Analyzes a set of column values and returns a score.
 * Higher score = more valuable as a dedicated search field.
 *
 * @param {string} columnName - The column header name
 * @param {string[]} values - Sample values from this column
 * @param {number} totalRows - Total number of sampled rows
 * @returns {{ score: number, reasons: string[] }}
 */
function scoreColumn(columnName, values, totalRows) {
  const reasons = [];
  let score = 0;

  const normalizedName = columnName.toLowerCase().replace(/[^a-z0-9_]/g, '_');

  // Filter out empty values for analysis
  const nonEmpty = values.filter(v => v != null && v !== '');
  if (nonEmpty.length === 0) {
    return { score: -100, reasons: ['empty column'] };
  }

  const fillRate = nonEmpty.length / totalRows;
  const distinctValues = new Set(nonEmpty);
  const uniqueness = distinctValues.size / nonEmpty.length;

  // ── 1. Known CRM field name boost ──
  if (KNOWN_CRM_PATTERNS[normalizedName] != null) {
    const boost = KNOWN_CRM_PATTERNS[normalizedName];
    score += boost;
    reasons.push(`known CRM field (+${boost})`);
  }

  // ── 2. Uniqueness scoring ──
  if (uniqueness > 0.9) {
    score += 10;
    reasons.push(`high uniqueness ${(uniqueness * 100).toFixed(0)}% (+10)`);
  } else if (uniqueness > 0.5) {
    score += 6;
    reasons.push(`medium uniqueness ${(uniqueness * 100).toFixed(0)}% (+6)`);
  } else if (uniqueness > 0.1) {
    score += 3;
    reasons.push(`low uniqueness ${(uniqueness * 100).toFixed(0)}% (+3)`);
  }

  // ── 3. Penalize near-constant columns ──
  if (distinctValues.size <= 2 && nonEmpty.length > 10) {
    score -= 10;
    reasons.push(`near-constant (${distinctValues.size} distinct) (-10)`);
  } else if (distinctValues.size <= 5 && nonEmpty.length > 50) {
    score -= 3;
    reasons.push(`very low cardinality (${distinctValues.size} distinct) (-3)`);
  }

  // ── 4. Pattern detection ──
  // Sample up to 100 values for pattern matching
  const sampleForPatterns = nonEmpty.slice(0, 100);
  let bestPattern = null;
  let bestPatternRate = 0;

  for (const [patternName, regex] of Object.entries(DATA_PATTERNS)) {
    const matchCount = sampleForPatterns.filter(v => regex.test(v.trim())).length;
    const matchRate = matchCount / sampleForPatterns.length;
    if (matchRate > 0.7 && matchRate > bestPatternRate) {
      bestPattern = patternName;
      bestPatternRate = matchRate;
    }
  }

  if (bestPattern) {
    const patternBoost = bestPattern === 'boolean' ? -2 : 8;
    score += patternBoost;
    reasons.push(`pattern: ${bestPattern} (${(bestPatternRate * 100).toFixed(0)}% match, ${patternBoost > 0 ? '+' : ''}${patternBoost})`);
  }

  // ── 5. Value length analysis ──
  const avgLength = nonEmpty.reduce((sum, v) => sum + v.length, 0) / nonEmpty.length;
  if (avgLength > 100) {
    // Long text blobs — bad for dedicated fields, good for attributesText
    score -= 5;
    reasons.push(`long values (avg ${avgLength.toFixed(0)} chars) (-5)`);
  } else if (avgLength <= 30) {
    // Short values — likely identifiers, codes, or categories
    score += 3;
    reasons.push(`short values (avg ${avgLength.toFixed(0)} chars) (+3)`);
  }

  // ── 6. Fill rate bonus ──
  if (fillRate > 0.9) {
    score += 2;
    reasons.push(`high fill rate ${(fillRate * 100).toFixed(0)}% (+2)`);
  } else if (fillRate < 0.3) {
    score -= 3;
    reasons.push(`low fill rate ${(fillRate * 100).toFixed(0)}% (-3)`);
  }

  return { score, reasons };
}

/**
 * Analyzes CSV rows and determines which attribute columns should be
 * promoted to dedicated MeiliSearch fields.
 *
 * @param {Object[]} sampleRows - Array of parsed CSV row objects (first N rows)
 * @param {string[]} [manualOverrides] - Optional column names to always promote
 * @returns {{ promotedColumns: Set<string>, analysisReport: Object[] }}
 */
function analyzeColumns(sampleRows, manualOverrides = []) {
  if (!sampleRows || sampleRows.length === 0) {
    logger.warn('[ColumnAnalyzer] No sample rows provided, using empty promoted set');
    return { promotedColumns: new Set(), analysisReport: [] };
  }

  // Core fields handled separately — skip them
  const CORE_FIELDS = new Set([
    'name', 'Name', 'first_name', 'FirstName', 'first',
    'last_name', 'LastName', 'last',
    'company', 'Company', 'company_name',
    'role', 'Role', 'title', 'Title', 'designation',
    'email', 'Email', 'notes', 'Notes',
  ]);

  // Collect all attribute column names (non-core)
  const columnNames = new Set();
  for (const row of sampleRows) {
    for (const key of Object.keys(row)) {
      if (!CORE_FIELDS.has(key)) {
        columnNames.add(key);
      }
    }
  }

  // Collect values per column
  const columnValues = {};
  for (const col of columnNames) {
    columnValues[col] = [];
  }
  for (const row of sampleRows) {
    for (const col of columnNames) {
      if (row[col] != null) {
        columnValues[col].push(String(row[col]));
      }
    }
  }

  // Score each column
  const analysisReport = [];
  for (const [col, values] of Object.entries(columnValues)) {
    const { score, reasons } = scoreColumn(col, values, sampleRows.length);
    analysisReport.push({
      column: col,
      normalizedKey: col.toLowerCase().replace(/[^a-z0-9_]/g, '_'),
      score,
      reasons,
      distinctCount: new Set(values.filter(v => v !== '')).size,
      fillRate: values.filter(v => v !== '').length / sampleRows.length,
      sampleValues: [...new Set(values.filter(v => v !== ''))].slice(0, 3),
    });
  }

  // Sort by score descending
  analysisReport.sort((a, b) => b.score - a.score);

  // Select top K columns for promotion
  const promotedColumns = new Set();

  // Always include manual overrides first
  for (const col of manualOverrides) {
    const normalized = col.toLowerCase().replace(/[^a-z0-9_]/g, '_');
    promotedColumns.add(normalized);
  }

  // Add top-scoring columns up to MAX_PROMOTED
  for (const entry of analysisReport) {
    if (promotedColumns.size >= MAX_PROMOTED) break;
    if (entry.score > 0) {
      promotedColumns.add(entry.normalizedKey);
    }
  }

  logger.info(`[ColumnAnalyzer] Analyzed ${analysisReport.length} columns, promoted ${promotedColumns.size}/${analysisReport.length}`);
  logger.info('[ColumnAnalyzer] Promoted columns:', [...promotedColumns]);
  logger.info('[ColumnAnalyzer] Full analysis:', analysisReport.map(r =>
    `${r.column} (score: ${r.score}, ${r.reasons.join('; ')})`
  ));

  return { promotedColumns, analysisReport };
}

module.exports = {
  analyzeColumns,
  scoreColumn,
  MAX_PROMOTED,
  SAMPLE_SIZE,
};
