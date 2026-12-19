import type { useTopicDirectory, useTopicExcerpts } from './topics';

export function DirectoryMore({ directory }: {directory:ReturnType<typeof useTopicDirectory | typeof useTopicExcerpts>}) {
  if (directory.isError) return <button className="btn-text" type="button"
    onClick={() => void (directory.isFetchNextPageError ? directory.fetchNextPage() : directory.refetch())}>
    读取失败，重试
  </button>;
  if (directory.isPending) return <p className="meta" role="status">正在读取…</p>;
  if (!directory.hasNextPage) return null;
  return <button type="button" className="btn-text" disabled={directory.isFetching}
    onClick={() => void directory.fetchNextPage()}>{directory.isFetchingNextPage ? '正在读取…' : '加载更多'}</button>;
}
