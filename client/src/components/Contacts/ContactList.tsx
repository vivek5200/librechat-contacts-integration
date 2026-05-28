import React, { useState, useCallback, useRef, useEffect } from 'react';
import { 
  useGetContactsInfiniteQuery, 
  useSearchContactsQuery, 
  useDeleteContactMutation,
  useBulkDeleteContactsMutation,
  useDeleteAllContactsMutation 
} from '~/data-provider';
import { Button, Input, Skeleton, useToastContext, NotificationSeverity } from '@librechat/client';

// Simple debounce hook
function useDebounce(value: string, delay: number) {
  const [debouncedValue, setDebouncedValue] = useState(value);
  React.useEffect(() => {
    const handler = setTimeout(() => setDebouncedValue(value), delay);
    return () => clearTimeout(handler);
  }, [value, delay]);
  return debouncedValue;
}

export default function ContactList() {
  const [search, setSearch] = useState('');
  const [selectedIds, setSelectedIds] = useState<Set<string>>(new Set());
  const [confirmAction, setConfirmAction] = useState<null | 'selected' | 'all' | string>(null);
  const { showToast } = useToastContext();
  
  const debouncedSearch = useDebounce(search, 300);
  
  // Infinite query for paginated list
  const infiniteQuery = useGetContactsInfiniteQuery(
    { limit: 50 },
    { enabled: !debouncedSearch },
  );
  const searchQuery = useSearchContactsQuery(debouncedSearch, { enabled: !!debouncedSearch });
  
  // Flatten all pages into a single contacts array
  const paginatedContacts = infiniteQuery.data?.pages?.flatMap(page => page.contacts) ?? [];
  const contacts = debouncedSearch ? searchQuery.data : paginatedContacts;
  const isLoading = debouncedSearch ? searchQuery.isLoading : infiniteQuery.isLoading;
  const totalCount = infiniteQuery.data?.pages?.[0]?.totalCount ?? 0;
  
  const deleteMutation = useDeleteContactMutation({
    onSuccess: () => showToast({ message: 'Contact deleted', severity: NotificationSeverity.SUCCESS }),
    onError: () => showToast({ message: 'Failed to delete contact', severity: NotificationSeverity.ERROR }),
  });
  const bulkDeleteMutation = useBulkDeleteContactsMutation({
    onSuccess: (res) => {
      setSelectedIds(new Set());
      showToast({ message: `Deleted ${res.count} contacts`, severity: NotificationSeverity.SUCCESS });
    },
    onError: () => showToast({ message: 'Failed to delete contacts', severity: NotificationSeverity.ERROR }),
  });
  const deleteAllMutation = useDeleteAllContactsMutation({
    onSuccess: (res) => {
      setSelectedIds(new Set());
      showToast({ message: `Deleted ${res.count} contacts`, severity: NotificationSeverity.SUCCESS });
    },
    onError: () => showToast({ message: 'Failed to delete contacts', severity: NotificationSeverity.ERROR }),
  });

  const toggleSelectAll = useCallback(() => {
    if (selectedIds.size === (contacts?.length ?? 0)) {
      setSelectedIds(new Set());
    } else {
      setSelectedIds(new Set(contacts?.map(c => c._id) ?? []));
    }
  }, [selectedIds.size, contacts]);

  const toggleSelect = useCallback((id: string) => {
    setSelectedIds(prev => {
      const next = new Set(prev);
      if (next.has(id)) {
        next.delete(id);
      } else {
        next.add(id);
      }
      return next;
    });
  }, []);

  const handleDeleteSelected = () => {
    if (confirmAction === 'selected') {
      bulkDeleteMutation.mutate(Array.from(selectedIds));
      setConfirmAction(null);
    } else {
      setConfirmAction('selected');
    }
  };

  const handleDeleteAll = () => {
    if (confirmAction === 'all') {
      deleteAllMutation.mutate();
      setConfirmAction(null);
    } else {
      setConfirmAction('all');
    }
  };

  const handleDeleteSingle = (contactId: string, contactName: string) => {
    if (confirmAction === contactId) {
      deleteMutation.mutate(contactId);
      setConfirmAction(null);
    } else {
      setConfirmAction(contactId);
    }
  };

  if (isLoading) {
    return (
      <div className="flex flex-col gap-2 p-2">
        <Skeleton className="h-12 w-full rounded-md" />
        <Skeleton className="h-12 w-full rounded-md" />
        <Skeleton className="h-12 w-full rounded-md" />
      </div>
    );
  }

  const hasContacts = contacts && contacts.length > 0;
  const displayCount = search ? contacts?.length : totalCount;

  return (
    <div className="flex flex-col gap-4 animate-in fade-in duration-300">
      <div className="flex justify-between items-center gap-4">
        <div className="relative flex-1 flex items-center gap-4">
          <Input 
            placeholder="Search contacts..." 
            value={search} 
            onChange={(e) => setSearch(e.target.value)}
            className="w-full bg-surface-tertiary border-border-light focus:ring-primary focus:border-primary pl-4 max-w-md"
          />
          {(displayCount > 0) && (
            <span className="text-sm text-text-secondary bg-surface-tertiary px-3 py-1 rounded-full border border-border-light font-medium whitespace-nowrap">
              {displayCount} {displayCount === 1 ? 'Contact' : 'Contacts'}
            </span>
          )}
        </div>
        {hasContacts && (
          <div className="flex gap-2">
            {selectedIds.size > 0 && (
              <Button 
                variant="outline" 
                className="text-red-500 border-red-500/30 hover:bg-red-500/10 text-xs px-3 h-9"
                onClick={handleDeleteSelected}
                disabled={bulkDeleteMutation.isLoading}
              >
                {confirmAction === 'selected' ? 'Confirm Delete?' : `Delete Selected (${selectedIds.size})`}
              </Button>
            )}
            <Button 
              variant="outline" 
              className="text-red-500 border-red-500/30 hover:bg-red-500/10 text-xs px-3 h-9"
              onClick={handleDeleteAll}
              disabled={deleteAllMutation.isLoading}
            >
              {confirmAction === 'all' ? 'Confirm Delete All?' : (deleteAllMutation.isLoading ? 'Deleting All...' : 'Delete All')}
            </Button>
          </div>
        )}
      </div>

      {!hasContacts ? (
        <div className="text-text-secondary py-16 text-center bg-surface-tertiary/30 rounded-lg border border-border-light border-dashed">
          <p className="text-lg">No contacts found.</p>
          <p className="text-sm opacity-60">Add a contact or import a CSV to get started.</p>
        </div>
      ) : (
        <div className="overflow-hidden rounded-xl border border-border-light dark:border-border-medium bg-surface-primary dark:bg-surface-secondary/50 shadow-sm backdrop-blur-sm">
          <div className="overflow-x-auto max-h-[55vh] overflow-y-auto">
            <table className="w-full text-sm text-left">
              <thead className="text-xs text-text-secondary uppercase bg-surface-tertiary border-b border-border-light dark:border-border-medium sticky top-0 z-10 backdrop-blur-none">
                <tr>
                  <th className="px-4 py-3 w-12 text-center">
                    <input 
                      type="checkbox" 
                      className="rounded border-border-medium cursor-pointer"
                      checked={selectedIds.size === contacts.length && contacts.length > 0}
                      onChange={toggleSelectAll}
                    />
                  </th>
                  <th className="px-4 py-3 font-semibold">Name</th>
                  <th className="px-4 py-3 font-semibold">Company / Role</th>
                  <th className="px-4 py-3 font-semibold">Email</th>
                  <th className="px-4 py-3 font-semibold">Attributes</th>
                  <th className="px-4 py-3 text-right">Actions</th>
                </tr>
              </thead>
              <tbody>
                {contacts.map((contact) => (
                  <tr 
                    key={contact._id} 
                    className="border-b border-border-light dark:border-border-medium/50 hover:bg-surface-tertiary/50 transition-colors group cursor-default"
                  >
                    <td className="px-4 py-3 text-center">
                      <input 
                        type="checkbox" 
                        className="rounded border-border-medium cursor-pointer"
                        checked={selectedIds.has(contact._id)}
                        onChange={() => toggleSelect(contact._id)}
                      />
                    </td>
                    <td className="px-4 py-3">
                      <div className="flex items-center gap-3">
                        <div className="w-8 h-8 rounded-full bg-primary/20 text-primary flex items-center justify-center font-bold text-xs shrink-0">
                          {contact.name.charAt(0).toUpperCase()}
                        </div>
                        <span className="font-medium text-text-primary">{contact.name}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-text-secondary">
                      <div className="flex flex-col">
                        <span>{contact.company || '-'}</span>
                        <span className="text-xs opacity-70">{contact.role}</span>
                      </div>
                    </td>
                    <td className="px-4 py-3 text-text-secondary">
                      {contact.email || '-'}
                    </td>
                    <td className="px-4 py-3 text-text-secondary text-xs max-w-[250px] overflow-hidden">
                      <div className="flex flex-wrap gap-1">
                      {contact.attributes && Object.keys(contact.attributes).length > 0
                        ? (() => {
                            // Filter out internal IDs and show meaningful attributes
                            const meaningful = Object.entries(contact.attributes)
                              .filter(([k]) => !k.toLowerCase().includes('id') && !k.startsWith('_'))
                              .slice(0, 3);
                            if (meaningful.length === 0) {
                              // Fallback: show first 3 non-empty attrs
                              return Object.entries(contact.attributes)
                                .filter(([, v]) => v && String(v).length < 50)
                                .slice(0, 3)
                                .map(([k, v]) => (
                                  <span key={k} className="inline-flex items-center gap-1 bg-surface-tertiary/60 px-2 py-0.5 rounded-md">
                                    <span className="opacity-60">{k}:</span> {String(v)}
                                  </span>
                                ));
                            }
                            return meaningful.map(([k, v]) => (
                              <span key={k} className="inline-flex items-center gap-1 bg-surface-tertiary/60 px-2 py-0.5 rounded-md">
                                <span className="opacity-60">{k}:</span> {String(v)}
                              </span>
                            ));
                          })()
                        : <span className="opacity-40">—</span>
                      }
                      </div>
                    </td>
                    <td className="px-4 py-3 text-right">
                      <button 
                        onClick={() => handleDeleteSingle(contact._id, contact.name)}
                        className={`p-2 rounded-md transition-opacity ${
                          confirmAction === contact._id 
                            ? 'text-red-500 bg-red-500/10 opacity-100' 
                            : 'text-text-secondary hover:text-red-500 opacity-0 group-hover:opacity-100 hover:bg-red-500/10'
                        }`}
                        title={confirmAction === contact._id ? 'Click again to confirm' : 'Delete Contact'}
                      >
                        <svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 24 24" fill="none" stroke="currentColor" strokeWidth="2" strokeLinecap="round" strokeLinejoin="round"><path d="M3 6h18"></path><path d="M19 6v14c0 1-1 2-2 2H7c-1 0-2-1-2-2V6"></path><path d="M8 6V4c0-1 1-2 2-2h4c1 0 2 1 2 2v2"></path></svg>
                      </button>
                    </td>
                  </tr>
                ))}
              </tbody>
            </table>
          </div>
          
          {/* Load More button for pagination */}
          {!debouncedSearch && infiniteQuery.hasNextPage && (
            <div className="flex justify-center py-4 border-t border-border-light dark:border-border-medium/50 bg-surface-tertiary/20">
              <Button
                variant="outline"
                className="text-sm px-6 h-9 bg-surface-primary dark:bg-surface-secondary border-border-light dark:border-border-medium hover:bg-surface-tertiary transition-all"
                onClick={() => infiniteQuery.fetchNextPage()}
                disabled={infiniteQuery.isFetchingNextPage}
              >
                {infiniteQuery.isFetchingNextPage ? (
                  <span className="flex items-center gap-2">
                    <svg className="animate-spin h-4 w-4" xmlns="http://www.w3.org/2000/svg" fill="none" viewBox="0 0 24 24">
                      <circle className="opacity-25" cx="12" cy="12" r="10" stroke="currentColor" strokeWidth="4"></circle>
                      <path className="opacity-75" fill="currentColor" d="M4 12a8 8 0 018-8V0C5.373 0 0 5.373 0 12h4zm2 5.291A7.962 7.962 0 014 12H0c0 3.042 1.135 5.824 3 7.938l3-2.647z"></path>
                    </svg>
                    Loading...
                  </span>
                ) : (
                  <span>
                    Load More ({paginatedContacts.length} of {totalCount})
                  </span>
                )}
              </Button>
            </div>
          )}
        </div>
      )}
    </div>
  );
}
