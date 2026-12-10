import { firebaseConfig } from './config';

type FirestoreValue =
  | { stringValue: string }
  | { integerValue: string }
  | { doubleValue: number }
  | { booleanValue: boolean }
  | { nullValue: null }
  | { timestampValue: string }
  | { arrayValue: { values?: FirestoreValue[] } }
  | { mapValue: { fields?: Record<string, FirestoreValue> } };

interface FirestoreDocumentResponse {
  name?: string;
  fields?: Record<string, FirestoreValue>;
}

const BASE_DOC_ROOT = `projects/${firebaseConfig.projectId}/databases/${firebaseConfig.firestoreDatabaseId || '(default)'}/documents`;

function decodeValue(val: FirestoreValue | undefined): unknown {
  if (!val) return undefined;
  if ('stringValue' in val) return val.stringValue;
  if ('integerValue' in val) return Number(val.integerValue);
  if ('doubleValue' in val) return val.doubleValue;
  if ('booleanValue' in val) return val.booleanValue;
  if ('nullValue' in val) return null;
  if ('timestampValue' in val) return val.timestampValue;
  if ('arrayValue' in val) return (val.arrayValue.values ?? []).map(decodeValue);
  if ('mapValue' in val) {
    const out: Record<string, unknown> = {};
    for (const [k, v] of Object.entries(val.mapValue.fields ?? {})) {
      out[k] = decodeValue(v);
    }
    return out;
  }
  return undefined;
}

export function encodeFirestoreValue(val: unknown): FirestoreValue {
  if (val === null || val === undefined) {
    return { nullValue: null };
  }
  if (typeof val === 'string') {
    return { stringValue: val };
  }
  if (typeof val === 'boolean') {
    return { booleanValue: val };
  }
  if (typeof val === 'number') {
    if (Number.isInteger(val)) {
      return { integerValue: String(val) };
    }
    return { doubleValue: val };
  }
  if (val instanceof Date) {
    return { timestampValue: val.toISOString() };
  }
  if (Array.isArray(val)) {
    return {
      arrayValue: {
        values: val.filter((v) => v !== undefined).map(encodeFirestoreValue),
      },
    };
  }
  if (typeof val === 'object') {
    const fields: Record<string, FirestoreValue> = {};
    for (const [k, v] of Object.entries(val as Record<string, unknown>)) {
      if (v !== undefined) {
        fields[k] = encodeFirestoreValue(v);
      }
    }
    return { mapValue: { fields } };
  }
  return { stringValue: String(val) };
}

function encodeFields(obj: Record<string, unknown>): Record<string, FirestoreValue> {
  const fields: Record<string, FirestoreValue> = {};
  for (const [k, v] of Object.entries(obj)) {
    if (v !== undefined) {
      fields[k] = encodeFirestoreValue(v);
    }
  }
  return fields;
}

function decodeDoc(doc: FirestoreDocumentResponse): Record<string, unknown> {
  const out: Record<string, unknown> = {};
  if (doc.name) {
    const parts = doc.name.split('/');
    out.id = parts[parts.length - 1];
  }
  for (const [k, v] of Object.entries(doc.fields ?? {})) {
    out[k] = decodeValue(v);
  }
  return out;
}

export async function getFirestoreDocWithUserToken(
  idToken: string,
  docPath: string
): Promise<Record<string, unknown> | null> {
  const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
  const cleanPath = docPath.replace(/^\/+/, '');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${dbId}/documents/${cleanPath}`;

  const res = await fetch(url, {
    method: 'GET',
    headers: {
      Authorization: `Bearer ${idToken}`,
      Accept: 'application/json',
    },
  });

  if (res.status === 404) {
    return null;
  }
  if (!res.ok) {
    if (res.status === 403 || res.status === 401) {
      return null;
    }
    throw new Error(`Firestore REST error (${res.status}) reading ${cleanPath}`);
  }

  const data = (await res.json()) as FirestoreDocumentResponse;
  return decodeDoc(data);
}

export async function commitFirestoreWriteWithUserToken(
  idToken: string,
  params: {
    mode: 'create' | 'update';
    docPath: string;
    data: Record<string, unknown>;
    serverTimestampFields?: string[];
  }
): Promise<void> {
  const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
  const cleanPath = params.docPath.replace(/^\/+/, '');
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${dbId}/documents:commit`;

  const fields = encodeFields(params.data);
  const fieldPaths = Object.keys(fields);
  const updateTransforms = (params.serverTimestampFields ?? []).map((fieldPath) => ({
    fieldPath,
    setToServerValue: 'REQUEST_TIME',
  }));

  const write: Record<string, unknown> = {
    update: {
      name: `${BASE_DOC_ROOT}/${cleanPath}`,
      fields,
    },
    currentDocument: { exists: params.mode === 'update' },
    ...(params.mode === 'update' ? { updateMask: { fieldPaths } } : {}),
    ...(updateTransforms.length > 0 ? { updateTransforms } : {}),
  };

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ writes: [write] }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Firestore commit failed (${res.status}) for ${cleanPath}: ${errText}`);
  }
}

export async function runFirestoreQueryWithUserToken(
  idToken: string,
  params: {
    collectionId: string;
    parentPath?: string;
    whereField?: string;
    whereOp?: 'EQUAL' | 'ARRAY_CONTAINS';
    whereValue?: unknown;
    limitCount?: number;
  }
): Promise<Record<string, unknown>[]> {
  const dbId = encodeURIComponent(firebaseConfig.firestoreDatabaseId || '(default)');
  const parentSuffix = params.parentPath ? `/${params.parentPath.replace(/^\/+/, '')}` : '';
  const url = `https://firestore.googleapis.com/v1/projects/${encodeURIComponent(
    firebaseConfig.projectId
  )}/databases/${dbId}/documents${parentSuffix}:runQuery`;

  const structuredQuery: Record<string, unknown> = {
    from: [{ collectionId: params.collectionId }],
    limit: params.limitCount ?? 200,
  };

  if (params.whereField && params.whereValue !== undefined) {
    structuredQuery.where = {
      fieldFilter: {
        field: { fieldPath: params.whereField },
        op: params.whereOp ?? 'EQUAL',
        value: encodeFirestoreValue(params.whereValue),
      },
    };
  }

  const res = await fetch(url, {
    method: 'POST',
    headers: {
      Authorization: `Bearer ${idToken}`,
      'Content-Type': 'application/json',
    },
    body: JSON.stringify({ structuredQuery }),
  });

  if (!res.ok) {
    const errText = await res.text().catch(() => '');
    throw new Error(`Firestore runQuery failed (${res.status}) for ${params.collectionId}: ${errText}`);
  }

  const rows = (await res.json()) as Array<{ document?: FirestoreDocumentResponse }>;
  return rows.filter((r) => Boolean(r.document)).map((r) => decodeDoc(r.document!));
}
