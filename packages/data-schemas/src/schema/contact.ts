import { Schema } from 'mongoose';
import type { IContact } from '~/types/contact';

const ContactSchema: Schema<IContact> = new Schema({
  userId: {
    type: Schema.Types.ObjectId,
    ref: 'User',
    index: true,
    required: true,
  },
  name: {
    type: String,
    required: true,
    index: true,
  },
  company: {
    type: String,
    index: true,
  },
  role: {
    type: String,
  },
  email: {
    type: String,
  },
  notes: {
    type: String,
  },
  attributes: {
    type: Map,
    of: String,
    default: () => new Map(),
  },
  created_at: {
    type: Date,
    default: Date.now,
  },
  updated_at: {
    type: Date,
    default: Date.now,
  },
  tenantId: {
    type: String,
    index: true,
  },
});

export default ContactSchema;
