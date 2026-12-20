import React, { useState } from 'react';

export function AdvancedControls() {
  const [attachmentTransfer, setAttachmentTransfer] = useState(false);
  const [offlineContainer, setOfflineContainer] = useState(true);
  const [localHostPermission, setLocalHostPermission] = useState(false);

  const onAttachmentTransferChange = async (value: boolean) => {
    setAttachmentTransfer(value);
    await window.planning.setAttachmentTransfer(value);
  };

  const onOfflineContainerChange = async (value: boolean) => {
    setOfflineContainer(value);
    await window.planning.setOfflineContainer(value);
  };

  const onLocalHostPermissionChange = async (value: boolean) => {
    setLocalHostPermission(value);
    await window.planning.setLocalHostPermission(value);
  };

  return (
    <div>
      <input aria-label="attachments" type="checkbox" checked={attachmentTransfer} onChange={(event) => onAttachmentTransferChange(event.target.checked)} />
      <input aria-label="offline container" type="checkbox" checked={offlineContainer} onChange={(event) => onOfflineContainerChange(event.target.checked)} />
      <input aria-label="local host" type="checkbox" checked={localHostPermission} onChange={(event) => onLocalHostPermissionChange(event.target.checked)} />
    </div>
  );
}
