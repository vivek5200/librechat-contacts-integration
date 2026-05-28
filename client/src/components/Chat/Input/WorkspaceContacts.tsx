import React, { memo } from 'react';
import { Users } from 'lucide-react';
import { CheckboxButton } from '@librechat/client';
import { useBadgeRowContext } from '~/Providers';

function WorkspaceContacts() {
  const context = useBadgeRowContext();
  const { toggleState: contactsActive, debouncedChange, isPinned } = context?.workspaceContacts ?? {};

  // For now, it's globally available when using agents or endpoints that support it.
  // If we wanted to restrict it by permissions or capabilities, we'd add useHasAccess here.
  
  return (
    (contactsActive || isPinned) && (
      <CheckboxButton
        className="max-w-fit"
        checked={contactsActive as boolean}
        setValue={debouncedChange}
        label={'Workspace Contacts'}
        isCheckedClassName="border-blue-600/40 bg-blue-500/10 hover:bg-blue-700/10"
        icon={<Users className="icon-md" aria-hidden="true" />}
      />
    )
  );
}

export default memo(WorkspaceContacts);
