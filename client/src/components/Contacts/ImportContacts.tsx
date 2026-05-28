import React, { useRef } from 'react';
import { Button, useToastContext, NotificationSeverity } from '@librechat/client';
import { useImportContactsMutation } from '~/data-provider';

export default function ImportContacts() {
  const fileInputRef = useRef<HTMLInputElement>(null);
  const { showToast } = useToastContext();

  const mutation = useImportContactsMutation({
    onSuccess: (res) => {
      if (res.message) {
        showToast({ message: res.message, severity: NotificationSeverity.SUCCESS });
      } else {
        showToast({ message: `Successfully imported ${res.count} contacts!`, severity: NotificationSeverity.SUCCESS });
      }
    },
    onError: (err) => showToast({ message: `Import failed: ${err.message}`, severity: NotificationSeverity.ERROR }),
  });

  const handleFileChange = (e: React.ChangeEvent<HTMLInputElement>) => {
    const file = e.target.files?.[0];
    if (!file) return;

    // Client-side validation: check file type and size
    if (!file.name.endsWith('.csv')) {
      showToast({ message: 'Please select a CSV file', severity: NotificationSeverity.WARNING });
      return;
    }
    if (file.size > 200 * 1024 * 1024) {
      showToast({ message: 'File exceeds 200MB limit', severity: NotificationSeverity.ERROR });
      return;
    }

    const formData = new FormData();
    formData.append('file', file);
    mutation.mutate(formData);
    
    if (fileInputRef.current) {
      fileInputRef.current.value = '';
    }
  };

  return (
    <div>
      <input 
        type="file" 
        accept=".csv" 
        className="hidden" 
        ref={fileInputRef}
        onChange={handleFileChange}
      />
      <Button 
        variant="outline" 
        className="bg-surface-primary dark:bg-surface-secondary border-border-light dark:border-border-medium shadow-sm hover:shadow-md transition-all hover:bg-surface-tertiary"
        onClick={() => fileInputRef.current?.click()} 
        disabled={mutation.isLoading}
      >
        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2"><path d="M21 15v4a2 2 0 0 1-2 2H5a2 2 0 0 1-2-2v-4"></path><polyline points="17 8 12 3 7 8"></polyline><line x1="12" y1="3" x2="12" y2="15"></line></svg>
        {mutation.isLoading ? 'Importing CSV...' : 'Import CSV'}
      </Button>
    </div>
  );
}
