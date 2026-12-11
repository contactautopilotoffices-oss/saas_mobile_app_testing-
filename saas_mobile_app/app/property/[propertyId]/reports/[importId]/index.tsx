import React from 'react';
import { Redirect, useGlobalSearchParams } from 'expo-router';

// Old placeholder route. The snag import report lives at reports/snags/[importId] (web: reports/[importId]).
export default function ImportReportRedirect() {
  const { propertyId, importId } = useGlobalSearchParams<{ propertyId: string; importId: string }>();
  return <Redirect href={`/property/${propertyId}/reports/snags/${importId}` as any} />;
}
