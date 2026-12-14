import { useMemo } from 'react';
import { useQuery } from '@tanstack/react-query';
import { apiQueryKey, dataQueryKey } from '@/api/mutator/query-keys';
import { clustersApi } from '@/features/admin/api/clustersApi';

/**
 * Dữ liệu cụm thi đua dùng chung cho các trang liệt kê địa phương:
 * - `groups`: danh sách cụm đã sắp xếp tự nhiên (Cụm 1, 2, …, 10) để truyền vào rowGrouping của DataTable
 * - `wardToCluster`: tra cụm theo mã phường/xã
 * Khi hệ thống chưa cấu hình cụm nào, `groups` rỗng — trang nên hiển thị phẳng như trước.
 */
export function useClusterGroupingData() {
  const clustersQuery = useQuery({
    queryKey: dataQueryKey(apiQueryKey({}, { url: '/api/v1/clusters' })),
    queryFn: () => clustersApi.list(),
  });

  const groups = useMemo(
    () =>
      (clustersQuery.data ?? [])
        .slice()
        .sort((a, b) => a.name.localeCompare(b.name, 'vi', { numeric: true }))
        .map((cluster) => ({ id: cluster.id, name: cluster.name })),
    [clustersQuery.data],
  );

  const wardToCluster = useMemo(() => {
    const map = new Map<string, string>();
    for (const cluster of clustersQuery.data ?? []) {
      for (const ward of cluster.wards ?? []) map.set(ward.wardCode, cluster.id);
    }
    return map;
  }, [clustersQuery.data]);

  return { groups, wardToCluster, isLoading: clustersQuery.isLoading };
}
