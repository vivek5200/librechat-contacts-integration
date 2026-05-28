const express = require('express');
const busboy = require('busboy');
const fs = require('fs');
const os = require('os');
const path = require('path');
const { parse } = require('csv-parse');
const { logger } = require('~/config');
const { requireJwtAuth, configMiddleware } = require('~/server/middleware');
const { generateCheckAccess } = require('@librechat/api');
const { PermissionTypes, Permissions } = require('librechat-data-provider');
const methods = require('~/models');
const mongoose = require('mongoose');
const meili = require('~/server/utils/meiliContacts');

const router = express.Router();

// Gate MeiliSearch sync behind environment check to avoid side-effects during tests
if (process.env.NODE_ENV !== 'test') {
  // meili.ensureContactsIndex().then(() => {
  //   meili.syncAllContacts(); // Mongoose is not connected yet when this runs
  // });
}

const checkContactRead = generateCheckAccess({
  permissionType: PermissionTypes.CONTACTS,
  permissions: [Permissions.USE, Permissions.READ],
  getRoleByName: methods.getRoleByName,
});
const checkContactCreate = generateCheckAccess({
  permissionType: PermissionTypes.CONTACTS,
  permissions: [Permissions.USE, Permissions.CREATE],
  getRoleByName: methods.getRoleByName,
});
const checkContactUpdate = generateCheckAccess({
  permissionType: PermissionTypes.CONTACTS,
  permissions: [Permissions.USE, Permissions.UPDATE],
  getRoleByName: methods.getRoleByName,
});

router.use(requireJwtAuth);
router.use(configMiddleware);

router.get('/', checkContactRead, async (req, res) => {
  try {
    const { cursor, limit } = req.query;
    const result = await methods.getContacts({
      userId: req.user.id,
      cursor,
      limit: limit ? parseInt(limit) : 20,
    });
    res.json(result);
  } catch (error) {
    logger.error('Error fetching contacts:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

router.get('/search', checkContactRead, async (req, res) => {
  try {
    const { q, limit } = req.query;
    if (!q) {
      return res.json([]);
    }
    
    const { hits } = await meili.searchContacts(req.user.id, q, limit ? parseInt(limit) : 20);
    const contactIds = hits.map(h => h.id);
    
    if (contactIds.length === 0) {
      return res.json([]);
    }
    
    const Contact = mongoose.models.Contact;
    const dbContacts = await Contact.find({ _id: { $in: contactIds }, userId: req.user.id }).lean();
    
    const orderedContacts = contactIds
      .map(id => dbContacts.find(c => c._id.toString() === id))
      .filter(Boolean);
      
    res.json(orderedContacts);
  } catch (error) {
    logger.error('Error searching contacts:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

router.get('/:id', checkContactRead, async (req, res) => {
  try {
    const contact = await methods.getContactById(req.user.id, req.params.id);
    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' });
    }
    res.json(contact);
  } catch (error) {
    logger.error('Error fetching contact:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

router.post('/', checkContactCreate, async (req, res) => {
  try {
    const { name, email, company, role, notes, attributes } = req.body;
    const contact = await methods.createContact({
      userId: req.user.id,
      name, email, company, role, notes, attributes,
    });
    
    await meili.indexContacts([contact]);
    
    res.status(201).json(contact);
  } catch (error) {
    logger.error('Error creating contact:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

router.patch('/:id', checkContactUpdate, async (req, res) => {
  try {
    const { name, email, company, role, notes, attributes } = req.body;
    const contact = await methods.updateContact(req.params.id, {
      userId: req.user.id,
      name, email, company, role, notes, attributes,
    });
    
    if (!contact) {
      return res.status(404).json({ message: 'Contact not found' });
    }
    
    await meili.indexContacts([contact]);
    
    res.json(contact);
  } catch (error) {
    logger.error('Error updating contact:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

router.delete('/', checkContactUpdate, async (req, res) => {
  try {
    const { contactIds } = req.body;
    if (!contactIds || !Array.isArray(contactIds)) {
      return res.status(400).json({ message: 'Invalid contactIds array' });
    }
    const result = await methods.bulkDeleteContacts(req.user.id, contactIds);
    await meili.removeMultipleContacts(contactIds);
    res.json({ success: true, count: result.deletedCount });
  } catch (error) {
    logger.error('Error bulk deleting contacts:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

router.delete('/all', checkContactUpdate, async (req, res) => {
  try {
    const result = await methods.deleteAllContacts(req.user.id);
    await meili.removeAllContacts(req.user.id);
    res.json({ success: true, count: result.deletedCount });
  } catch (error) {
    logger.error('Error deleting all contacts:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

router.delete('/:id', checkContactUpdate, async (req, res) => {
  try {
    const ok = await methods.deleteContact(req.user.id, req.params.id);
    if (!ok) {
      return res.status(404).json({ message: 'Contact not found' });
    }
    
    await meili.removeContact(req.params.id);
    
    res.status(204).end();
  } catch (error) {
    logger.error('Error deleting contact:', error);
    res.status(500).json({ message: 'Internal server error' });
  }
});

// ──────────────────────────────────────────────
// CSV Import — Background Processing
// ──────────────────────────────────────────────

const STANDARD_FIELDS = new Set([
  'name', 'Name', 'first_name', 'FirstName', 'first',
  'last_name', 'LastName', 'last',
  'company', 'Company', 'company_name',
  'role', 'Role', 'title', 'Title', 'designation',
  'email', 'Email', 'notes', 'Notes',
]);

function parseContactRecord(record) {
  const firstName = record.first_name || record.FirstName || record.first || '';
  const lastName = record.last_name || record.LastName || record.last || '';
  const combinedName = (firstName + ' ' + lastName).trim();

  const contactData = {
    name: record.name || record.Name || combinedName,
    company: record.company || record.Company || record.company_name,
    role: record.role || record.Role || record.title || record.Title || record.designation,
    email: record.email || record.Email,
    notes: record.notes || record.Notes,
    attributes: {},
  };

  Object.entries(record).forEach(([key, value]) => {
    if (!STANDARD_FIELDS.has(key) && value) {
      contactData.attributes[key] = value;
    }
  });

  return contactData.name ? contactData : null;
}

/**
 * Processes a CSV file in the background after the HTTP response has been sent.
 * Uses async iteration with backpressure control for memory safety.
 */
/**
 * Processes a CSV file in the background after the HTTP response has been sent.
 * Uses async iteration with backpressure control for memory safety.
 *
 * @param {string} filePath - Path to the uploaded CSV temp file
 * @param {string} userId - The importing user's ID
 * @param {string[]} [manualOverrides=[]] - Column names the user wants always promoted
 */
async function processBackgroundImport(filePath, userId, manualOverrides = []) {
  const BATCH_SIZE = 5000;
  let totalProcessed = 0;
  let totalSkipped = 0;
  let contactsBuffer = [];
  const startTime = Date.now();

  // Column analyzer integration: collect sample rows for analysis
  const { analyzeColumns, SAMPLE_SIZE } = require('~/server/utils/columnAnalyzer');
  const sampleRows = [];
  let analysisComplete = false;

  if (manualOverrides.length > 0) {
    logger.info(`[ContactImport] User-specified promoted columns: ${manualOverrides.join(', ')}`);
  }

  logger.info(`[ContactImport] Background job started for user ${userId}, file: ${filePath}`);

  try {
    const fileStream = fs.createReadStream(filePath);
    const parser = fileStream.pipe(parse({
      columns: true,
      skip_empty_lines: true,
      trim: true,
      relax_column_count: true,
    }));

    for await (const record of parser) {
      // Collect raw records for column analysis (first SAMPLE_SIZE rows)
      if (sampleRows.length < SAMPLE_SIZE) {
        sampleRows.push(record);
      }

      const contactData = parseContactRecord(record);
      if (!contactData) {
        totalSkipped++;
        continue;
      }

      contactsBuffer.push(contactData);

      if (contactsBuffer.length >= BATCH_SIZE) {
        // Run column analysis once after first batch is ready
        if (!analysisComplete && sampleRows.length > 0) {
          try {
            const { promotedColumns, analysisReport } = analyzeColumns(sampleRows, manualOverrides);
            await meili.updatePromotedAttrs(promotedColumns);
            logger.info(`[ContactImport] Column analysis complete: ${promotedColumns.size} columns promoted`);
            logger.info('[ContactImport] Analysis report:', JSON.stringify(
              analysisReport.slice(0, 10).map(r => ({
                column: r.column,
                score: r.score,
                promoted: promotedColumns.has(r.normalizedKey),
                reasons: r.reasons,
              })), null, 2
            ));
          } catch (analyzerErr) {
            logger.error('[ContactImport] Column analyzer failed, using defaults:', analyzerErr);
          }
          analysisComplete = true;
        }

        const batch = contactsBuffer;
        contactsBuffer = [];

        try {
          const docs = await methods.bulkCreateContacts(userId, batch);
          totalProcessed += docs.length;

          // Fire-and-forget MeiliSearch indexing — don't block the CSV stream
          meili.indexContacts(docs).catch((err) =>
            logger.error('[ContactImport] MeiliSearch batch indexing error:', err)
          );
        } catch (err) {
          logger.error(`[ContactImport] MongoDB batch insert failed: ${err.message}`);
        }

        if (totalProcessed % 50000 === 0) {
          logger.info(`[ContactImport] Progress: ${totalProcessed} contacts saved (${Math.round((Date.now() - startTime) / 1000)}s elapsed)`);
        }
      }
    }

    // Run analysis if we never hit BATCH_SIZE (small CSV)
    if (!analysisComplete && sampleRows.length > 0) {
      try {
        const { promotedColumns, analysisReport } = analyzeColumns(sampleRows, manualOverrides);
        await meili.updatePromotedAttrs(promotedColumns);
        logger.info(`[ContactImport] Column analysis complete: ${promotedColumns.size} columns promoted`);
        logger.info('[ContactImport] Analysis report:', JSON.stringify(
          analysisReport.slice(0, 10).map(r => ({
            column: r.column,
            score: r.score,
            promoted: promotedColumns.has(r.normalizedKey),
            reasons: r.reasons,
          })), null, 2
        ));
      } catch (analyzerErr) {
        logger.error('[ContactImport] Column analyzer failed, using defaults:', analyzerErr);
      }
      analysisComplete = true;
    }

    // Flush the remaining buffer
    if (contactsBuffer.length > 0) {
      try {
        const docs = await methods.bulkCreateContacts(userId, contactsBuffer);
        totalProcessed += docs.length;
        meili.indexContacts(docs).catch((err) =>
          logger.error('[ContactImport] MeiliSearch final batch indexing error:', err)
        );
      } catch (err) {
        logger.error(`[ContactImport] MongoDB final batch insert failed: ${err.message}`);
      }
    }

    const elapsed = Math.round((Date.now() - startTime) / 1000);
    logger.info(`[ContactImport] ✅ Background job completed: ${totalProcessed} contacts imported, ${totalSkipped} skipped, in ${elapsed}s`);
  } catch (error) {
    logger.error('[ContactImport] Background job failed:', error);
  } finally {
    // Clean up the temp file
    try {
      fs.unlinkSync(filePath);
    } catch (e) {
      /* ignore cleanup errors */
    }
  }
}

router.post('/import', checkContactCreate, (req, res) => {
  const bb = busboy({ headers: req.headers, limits: { fileSize: 200 * 1024 * 1024 } }); // 200MB limit
  const userId = req.user.id;
  let fileReceived = false;
  let manualOverrides = [];

  // Capture form fields (e.g., promoted_columns sent alongside the CSV file)
  bb.on('field', (fieldname, val) => {
    if (fieldname === 'promoted_columns') {
      try {
        // Accept JSON array: ["pincode", "lead_id", "blood_group"]
        // Or comma-separated: "pincode,lead_id,blood_group"
        manualOverrides = val.startsWith('[') ? JSON.parse(val) : val.split(',').map(s => s.trim()).filter(Boolean);
        logger.info(`[ContactImport] User override promoted_columns: ${manualOverrides.join(', ')}`);
      } catch (e) {
        logger.warn(`[ContactImport] Failed to parse promoted_columns field: ${val}`);
      }
    }
  });

  bb.on('file', (name, file, info) => {
    fileReceived = true;

    // Stream the upload to a temporary file on disk
    const tmpFile = path.join(os.tmpdir(), `contacts-import-${userId}-${Date.now()}.csv`);
    const writeStream = fs.createWriteStream(tmpFile);

    file.pipe(writeStream);

    writeStream.on('finish', () => {
      // File is saved — kick off background processing (don't await)
      processBackgroundImport(tmpFile, userId, manualOverrides).catch((err) =>
        logger.error('[ContactImport] Unexpected background error:', err)
      );
    });

    writeStream.on('error', (err) => {
      logger.error('[ContactImport] Failed to save temp file:', err);
    });
  });

  bb.on('finish', () => {
    if (fileReceived) {
      // Return immediately — the background job will handle the rest
      res.status(202).json({
        success: true,
        message: 'Import started in background. Contacts will appear as they are processed.',
      });
    } else {
      res.status(400).json({ message: 'No file uploaded' });
    }
  });

  bb.on('error', (err) => {
    logger.error('[ContactImport] Busboy error:', err);
    res.status(500).json({ message: 'Upload failed' });
  });

  req.pipe(bb);
});

module.exports = router;
