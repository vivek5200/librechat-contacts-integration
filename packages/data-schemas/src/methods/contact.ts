import { Types } from 'mongoose';
import type * as t from '~/types';
import logger from '~/config/winston';

export function createContactMethods(mongoose: typeof import('mongoose')) {
  /**
   * Creates a new contact for a user
   */
  async function createContact(params: t.CreateContactParams): Promise<t.IContactLean> {
    try {
      const Contact = mongoose.models.Contact;
      const contact = await Contact.create({
        userId: params.userId,
        name: params.name,
        company: params.company,
        role: params.role,
        email: params.email,
        notes: params.notes,
        attributes: params.attributes || {},
        updated_at: new Date(),
      });
      return contact.toObject() as t.IContactLean;
    } catch (error) {
      throw new Error(
        `Failed to create contact: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Bulk creates contacts
   */
  async function bulkCreateContacts(
    userId: string | Types.ObjectId,
    contacts: Array<Omit<t.CreateContactParams, 'userId'>>
  ): Promise<t.IContactLean[]> {
    try {
      const Contact = mongoose.models.Contact;
      const documents = contacts.map((c) => ({
        ...c,
        userId,
        updated_at: new Date(),
      }));
      
      const result = await Contact.insertMany(documents, { ordered: false });
      return result.map(doc => doc.toObject()) as t.IContactLean[];
    } catch (error) {
      logger.error('Failed to bulk create contacts:', error);
      throw new Error(
        `Failed to bulk create contacts: ${error instanceof Error ? error.message : 'Unknown error'}`
      );
    }
  }

  /**
   * Gets a list of contacts with cursor pagination
   */
  async function getContacts({
    userId,
    cursor,
    limit = 20,
  }: t.ContactListParams): Promise<t.ContactListResponse> {
    try {
      const Contact = mongoose.models.Contact;
      const query: any = { userId };
      
      if (cursor) {
        query._id = { $gt: cursor };
      }
      
      const contacts = await Contact.find(query)
        .sort({ _id: 1 })
        .limit(limit + 1)
        .lean();
        
      const hasNextPage = contacts.length > limit;
      const results = hasNextPage ? contacts.slice(0, limit) : contacts;
      
      const nextCursor = hasNextPage ? results[results.length - 1]._id.toString() : null;
      
      const totalCount = await Contact.countDocuments({ userId });

      return {
        contacts: results as t.IContactLean[],
        nextCursor,
        hasNextPage,
        totalCount,
      };
    } catch (error) {
      throw new Error(
        `Failed to get contacts: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Gets a single contact by ID
   */
  async function getContactById(
    userId: string | Types.ObjectId,
    contactId: string | Types.ObjectId
  ): Promise<t.IContactLean | null> {
    try {
      const Contact = mongoose.models.Contact;
      return (await Contact.findOne({ _id: contactId, userId }).lean()) as t.IContactLean | null;
    } catch (error) {
      throw new Error(
        `Failed to get contact: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Updates an existing contact
   */
  async function updateContact(
    contactId: string | Types.ObjectId,
    params: t.UpdateContactParams
  ): Promise<t.IContactLean | null> {
    try {
      const Contact = mongoose.models.Contact;
      const { userId, ...fieldsToUpdate } = params;
      const updateData = {
        ...fieldsToUpdate,
        updated_at: new Date(),
      };

      return (await Contact.findOneAndUpdate(
        { _id: contactId, userId },
        updateData,
        { new: true }
      ).lean()) as t.IContactLean | null;
    } catch (error) {
      throw new Error(
        `Failed to update contact: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Deletes a contact
   */
  async function deleteContact(
    userId: string | Types.ObjectId,
    contactId: string | Types.ObjectId
  ): Promise<boolean> {
    try {
      const Contact = mongoose.models.Contact;
      const result = await Contact.findOneAndDelete({ _id: contactId, userId });
      return !!result;
    } catch (error) {
      throw new Error(
        `Failed to delete contact: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Bulk deletes contacts
   */
  async function bulkDeleteContacts(
    userId: string | Types.ObjectId,
    contactIds: string[] | Types.ObjectId[]
  ): Promise<{ deletedCount: number }> {
    try {
      const Contact = mongoose.models.Contact;
      const result = await Contact.deleteMany({ _id: { $in: contactIds }, userId });
      return { deletedCount: result.deletedCount || 0 };
    } catch (error) {
      throw new Error(
        `Failed to bulk delete contacts: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Deletes all contacts for a user
   */
  async function deleteAllContacts(userId: string | Types.ObjectId): Promise<{ deletedCount: number }> {
    try {
      const Contact = mongoose.models.Contact;
      const result = await Contact.deleteMany({ userId });
      return { deletedCount: result.deletedCount || 0 };
    } catch (error) {
      throw new Error(
        `Failed to delete all contacts: ${error instanceof Error ? error.message : 'Unknown error'}`,
      );
    }
  }

  /**
   * Formats contacts into a prompt string for LLM context
   */
  function formatContactsForChat(contacts: t.IContactLean[]): string {
    if (!contacts || contacts.length === 0) {
      return '';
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

  return {
    createContact,
    bulkCreateContacts,
    getContacts,
    getContactById,
    updateContact,
    deleteContact,
    bulkDeleteContacts,
    deleteAllContacts,
    formatContactsForChat,
  };
}

export type ContactMethods = ReturnType<typeof createContactMethods>;
