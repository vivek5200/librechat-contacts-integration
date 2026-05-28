import React, { useState } from 'react';
import { Button, Input, Textarea, Label } from '@librechat/client';
import { useCreateContactMutation } from '~/data-provider';

export default function ContactForm({ onCancel }: { onCancel: () => void }) {
  const [formData, setFormData] = useState({ name: '', company: '', role: '', email: '', notes: '' });
  const mutation = useCreateContactMutation({
    onSuccess: () => onCancel()
  });

  const handleSubmit = (e: React.FormEvent) => {
    e.preventDefault();
    mutation.mutate(formData);
  };

  return (
    <form onSubmit={handleSubmit} className="flex flex-col gap-6 bg-surface-tertiary/20 p-6 rounded-xl border border-border-light/50 dark:border-border-medium/30 backdrop-blur-sm">
      <div className="flex items-center gap-3 border-b border-border-light dark:border-border-medium/50 pb-4">
        <div className="w-10 h-10 rounded-full bg-primary/20 text-primary flex items-center justify-center font-bold">
          <svg xmlns="http://www.w3.org/2000/svg" width="20" height="20" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M19 21v-2a4 4 0 0 0-4-4H9a4 4 0 0 0-4 4v2"></path><circle cx="12" cy="7" r="4"></circle></svg>
        </div>
        <div>
          <h3 className="font-semibold text-lg text-text-primary">Add New Contact</h3>
          <p className="text-xs text-text-secondary">Enter details to add this person to your workspace.</p>
        </div>
      </div>

      <div className="grid grid-cols-1 md:grid-cols-2 gap-5">
        <div className="flex flex-col gap-2">
          <Label className="text-text-primary font-medium">Full Name <span className="text-red-500">*</span></Label>
          <Input 
            required 
            placeholder="e.g. Jane Doe"
            value={formData.name} 
            onChange={(e) => setFormData({...formData, name: e.target.value})} 
            className="bg-surface-primary dark:bg-surface-secondary border-border-light dark:border-border-medium focus:ring-primary transition-all"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label className="text-text-primary font-medium">Email Address</Label>
          <Input 
            type="email" 
            placeholder="jane@example.com"
            value={formData.email} 
            onChange={(e) => setFormData({...formData, email: e.target.value})} 
            className="bg-surface-primary dark:bg-surface-secondary border-border-light dark:border-border-medium focus:ring-primary transition-all"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label className="text-text-primary font-medium">Company</Label>
          <Input 
            placeholder="Acme Corp"
            value={formData.company} 
            onChange={(e) => setFormData({...formData, company: e.target.value})} 
            className="bg-surface-primary dark:bg-surface-secondary border-border-light dark:border-border-medium focus:ring-primary transition-all"
          />
        </div>
        <div className="flex flex-col gap-2">
          <Label className="text-text-primary font-medium">Job Title / Role</Label>
          <Input 
            placeholder="Software Engineer"
            value={formData.role} 
            onChange={(e) => setFormData({...formData, role: e.target.value})} 
            className="bg-surface-primary dark:bg-surface-secondary border-border-light dark:border-border-medium focus:ring-primary transition-all"
          />
        </div>
      </div>

      <div className="flex flex-col gap-2">
        <Label className="text-text-primary font-medium">Additional Notes</Label>
        <Textarea 
          placeholder="Any important details about this contact..."
          value={formData.notes} 
          onChange={(e) => setFormData({...formData, notes: e.target.value})} 
          className="bg-surface-primary dark:bg-surface-secondary border-border-light dark:border-border-medium focus:ring-primary transition-all resize-none h-24"
        />
      </div>

      <div className="flex justify-end gap-3 pt-4 border-t border-border-light dark:border-border-medium/50">
        <Button variant="outline" type="button" onClick={onCancel} className="hover:bg-surface-tertiary">
          Cancel
        </Button>
        <Button type="submit" disabled={mutation.isLoading} className="bg-green-600 hover:bg-green-500 text-white shadow-md hover:shadow-lg transition-all">
          {mutation.isLoading ? 'Saving...' : 'Save Contact'}
        </Button>
      </div>
    </form>
  );
}
