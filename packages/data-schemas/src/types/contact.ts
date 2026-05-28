import type { Types, Document } from 'mongoose';

export interface IContact extends Document {
  userId: Types.ObjectId;
  name: string;
  company?: string;
  role?: string;
  email?: string;
  notes?: string;
  attributes?: Map<string, string>;
  created_at?: Date;
  updated_at?: Date;
  tenantId?: string;
}

export interface IContactLean {
  _id: Types.ObjectId;
  userId: Types.ObjectId;
  name: string;
  company?: string;
  role?: string;
  email?: string;
  notes?: string;
  attributes?: Record<string, string>;
  created_at?: Date;
  updated_at?: Date;
  tenantId?: string;
  __v?: number;
}

export interface CreateContactParams {
  userId: string | Types.ObjectId;
  name: string;
  company?: string;
  role?: string;
  email?: string;
  notes?: string;
  attributes?: Record<string, string>;
}

export interface UpdateContactParams {
  userId: string | Types.ObjectId;
  name?: string;
  company?: string;
  role?: string;
  email?: string;
  notes?: string;
  attributes?: Record<string, string>;
}

export interface ContactListParams {
  userId: string | Types.ObjectId;
  cursor?: string;
  limit?: number;
}

export interface ContactListResponse {
  contacts: IContactLean[];
  nextCursor?: string | null;
  hasNextPage: boolean;
  totalCount?: number;
}
