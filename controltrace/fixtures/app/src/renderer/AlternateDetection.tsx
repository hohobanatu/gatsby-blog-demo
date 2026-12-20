import React, { useState } from 'react';

export function AlternateDetection() {
  const [alternateDetection, setAlternateDetection] = useState(true);

  const onAlternateDetectionChange = async (value: boolean) => {
    setAlternateDetection(value);
    try {
      await window.planning.setAlternateDetection(value);
      setAlternateDetection(await window.planning.getAlternateDetection());
    } catch {
      setAlternateDetection(await window.planning.getAlternateDetection());
    }
  };

  return <input aria-label="alternate detection" type="checkbox" checked={alternateDetection} onChange={(event) => onAlternateDetectionChange(event.target.checked)} />;
}
