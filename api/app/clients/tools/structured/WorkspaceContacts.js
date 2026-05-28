const { z } = require('zod');
const { Tool } = require('@librechat/agents/langchain/tools');
const { searchContacts } = require('~/server/utils/meiliContacts');
const db = require('~/models');

const workspaceContactsSchema = {
  type: 'object',
  properties: {
    query: {
      type: 'string',
      minLength: 1,
      description: 'The search query string. Use names, companies, roles, emails, or attributes to search for contacts.',
    },
    limit: {
      type: 'number',
      minimum: 1,
      maximum: 50,
      description: 'The maximum number of contacts to return. Defaults to 20.',
    },
  },
  required: ['query'],
};

class WorkspaceContacts extends Tool {
  static lc_name() {
    return 'WorkspaceContacts';
  }

  constructor(fields = {}) {
    super(fields);
    this.override = fields.override ?? false;
    this.userId = fields.userId;

    this.name = 'workspace_contacts';
    this.description = 'Search the workspace CRM for contacts to find their details like name, company, role, email, notes, and custom attributes.';
    this.schema = workspaceContactsSchema;
  }

  static get jsonSchema() {
    return workspaceContactsSchema;
  }

  formatContactsForChat(contacts) {
    if (!contacts || contacts.length === 0) {
      return 'No contacts found.';
    }
    
    return contacts.map(c => {
      let result = `Name: ${c.name}`;
      if (c.company) result += `\nCompany: ${c.company}`;
      if (c.role) result += `\nRole: ${c.role}`;
      if (c.email) result += `\nEmail: ${c.email}`;
      if (c.notes) result += `\nNotes: ${c.notes}`;
      
      if (c.attributes && Object.keys(c.attributes).length > 0) {
        const attrStrs = Object.entries(c.attributes).map(([k, v]) => `${k}: ${v}`);
        result += `\nAttributes: ${attrStrs.join(', ')}`;
      }
      return result;
    }).join('\n\n---\n\n');
  }

  async _call(input) {
    const { query, limit = 20 } = input;
    
    try {
      // Search MeiliSearch for relevance-ranked hits
      const hits = await searchContacts(this.userId, query, limit);
      if (!hits || hits.length === 0) return 'No contacts found.';

      // Fetch fresh data from MongoDB to avoid stale MeiliSearch results
      const mongoose = require('mongoose');
      const Contact = mongoose.models.Contact;
      const contactIds = hits.map(h => h.id);
      const dbContacts = await Contact.find({ _id: { $in: contactIds }, userId: this.userId }).lean();
      
      return this.formatContactsForChat(dbContacts);
    } catch (error) {
      return `Error searching contacts: ${error.message}`;
    }
  }
}

module.exports = WorkspaceContacts;
