export interface SnapshotReference {
  key: string;

  sizeBytes: number;

  sha256: string;
}

export interface SnapshotStorage {
  put(snapshotId: string, content: Uint8Array): Promise<SnapshotReference>;

  get(reference: SnapshotReference): Promise<Uint8Array | null>;
}
