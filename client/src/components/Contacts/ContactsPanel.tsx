import React, { useState } from 'react';
import { useQueryClient } from '@tanstack/react-query';
import { QueryKeys } from 'librechat-data-provider';
import { Dialog, DialogContent, DialogHeader, DialogTitle, Button } from '@librechat/client';
import ImportContacts from './ImportContacts';
import ContactList from './ContactList';
import ContactForm from './ContactForm';

export default function ContactsPanel({ open, onOpenChange, triggerRef }: { open: boolean, onOpenChange: (open: boolean) => void, triggerRef?: React.RefObject<HTMLButtonElement> }) {
  const [isCreating, setIsCreating] = useState(false);
  const [isRefreshing, setIsRefreshing] = useState(false);
  const queryClient = useQueryClient();

  const handleRefresh = async () => {
    setIsRefreshing(true);
    await queryClient.invalidateQueries({ queryKey: [QueryKeys.contacts] });
    // Small delay so the spinner is visible even on fast networks
    setTimeout(() => setIsRefreshing(false), 500);
  };

  return (
    <Dialog open={open} onOpenChange={onOpenChange}>
      <DialogContent className="max-w-5xl w-[95vw] max-h-[90vh] overflow-hidden flex flex-col bg-surface-primary/95 dark:bg-surface-secondary/90 backdrop-blur-xl text-text-primary border-border-light/50 dark:border-border-medium/30 rounded-2xl shadow-2xl p-0">
        <DialogHeader className="px-6 py-4 border-b border-border-light dark:border-border-medium/50 bg-surface-tertiary/30">
          <DialogTitle className="text-xl font-semibold flex items-center gap-2">
            <svg xmlns="http://www.w3.org/2000/svg" width="24" height="24" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="text-primary"><path d="M16 21v-2a4 4 0 0 0-4-4H6a4 4 0 0 0-4 4v2"></path><circle cx="9" cy="7" r="4"></circle><path d="M22 21v-2a4 4 0 0 0-3-3.87"></path><path d="M16 3.13a4 4 0 0 1 0 7.75"></path></svg>
            Workspace Contacts
          </DialogTitle>
        </DialogHeader>
        
        <div className="flex-1 overflow-y-auto p-6">
          {isCreating ? (
            <div className="max-w-2xl mx-auto animate-in fade-in slide-in-from-bottom-4 duration-300">
              <ContactForm onCancel={() => setIsCreating(false)} />
            </div>
          ) : (
            <div className="flex flex-col gap-6 animate-in fade-in duration-300 h-full">
              <div className="flex justify-between items-center bg-surface-tertiary/20 p-4 rounded-xl border border-border-light/50 dark:border-border-medium/30 backdrop-blur-sm">
                <div>
                  <h3 className="font-medium text-text-primary">Manage Contacts</h3>
                  <p className="text-sm text-text-secondary">View, import, and organize your AI's network.</p>
                </div>
                <div className="flex gap-3 items-center">
                  {/* Refresh button */}
                  <Button
                    variant="outline"
                    className="bg-surface-primary dark:bg-surface-secondary border-border-light dark:border-border-medium shadow-sm hover:shadow-md transition-all hover:bg-surface-tertiary p-2 h-9 w-9"
                    onClick={handleRefresh}
                    disabled={isRefreshing}
                    title="Refresh contacts list"
                  >
                    <svg
                      xmlns="http://www.w3.org/2000/svg"
                      width="16"
                      height="16"
                      viewBox="0 0 24 24"
                      fill="none"
                      stroke="currentColor"
                      strokeWidth="2"
                      strokeLinecap="round"
                      strokeLinejoin="round"
                      className={isRefreshing ? 'animate-spin' : ''}
                    >
                      <path d="M21 12a9 9 0 0 0-9-9 9.75 9.75 0 0 0-6.74 2.74L3 8" />
                      <path d="M3 3v5h5" />
                      <path d="M3 12a9 9 0 0 0 9 9 9.75 9.75 0 0 0 6.74-2.74L21 16" />
                      <path d="M16 16h5v5" />
                    </svg>
                  </Button>
                  <ImportContacts />
                  <Button 
                    className="bg-green-600 hover:bg-green-500 text-white shadow-md hover:shadow-lg transition-all" 
                    onClick={() => setIsCreating(true)}
                  >
                    <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round" className="mr-2"><path d="M5 12h14"/><path d="M12 5v14"/></svg>
                    New Contact
                  </Button>
                </div>
              </div>
              <ContactList />
            </div>
          )}
        </div>
      </DialogContent>
    </Dialog>
  );
}
