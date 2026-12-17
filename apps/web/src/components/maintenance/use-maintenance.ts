'use client';

import { useQuery } from '@tanstack/react-query';

import type {
  JobDto,
  MaintenanceSettingsDto,
  MyJobsDto,
  PlannedMaintenanceDto,
  QuoteDto,
  SlaPolicyDto,
  WorkLogDto,
  WorkOrderAssignmentDto,
  WorkOrderDto,
  WorkOrderHistoryDto,
  WorkOrderPhotoDto,
  WorkOrderUpdateDto,
} from '@/lib/api-schema';
import { bff } from '@/lib/bff';

/**
 * One work order and its tabs (MR-3). Keys start with "record" so every write
 * refreshes them (useRefreshAll), as the lettings records do.
 */
export function useWorkOrder(id: string) {
  return useQuery({ queryKey: ['record', 'work-order', id], queryFn: ({ signal }) => bff<WorkOrderDto>(`work-orders/${id}`, { signal }), enabled: id !== '' });
}

export function useWorkOrderUpdates(id: string, enabled = true) {
  return useQuery({ queryKey: ['record', 'work-order-updates', id], queryFn: ({ signal }) => bff<WorkOrderUpdateDto[]>(`work-orders/${id}/updates`, { signal }), enabled });
}

export function useWorkOrderQuotes(id: string, enabled = true) {
  return useQuery({ queryKey: ['record', 'work-order-quotes', id], queryFn: ({ signal }) => bff<QuoteDto[]>(`work-orders/${id}/quotes`, { signal }), enabled });
}

export function useWorkOrderLogs(id: string, enabled = true) {
  return useQuery({ queryKey: ['record', 'work-order-logs', id], queryFn: ({ signal }) => bff<WorkLogDto[]>(`work-orders/${id}/work-logs`, { signal }), enabled });
}

export function useWorkOrderPhotos(id: string, enabled = true) {
  return useQuery({ queryKey: ['record', 'work-order-photos', id], queryFn: ({ signal }) => bff<WorkOrderPhotoDto[]>(`work-orders/${id}/photos`, { signal }), enabled });
}

export function useWorkOrderHistory(id: string, enabled = true) {
  return useQuery({ queryKey: ['record', 'work-order-history', id], queryFn: ({ signal }) => bff<WorkOrderHistoryDto[]>(`work-orders/${id}/history`, { signal }), enabled });
}

export function useWorkOrderAssignments(id: string, enabled = true) {
  return useQuery({ queryKey: ['record', 'work-order-assignments', id], queryFn: ({ signal }) => bff<WorkOrderAssignmentDto[]>(`work-orders/${id}/assignments`, { signal }), enabled });
}

export function useMaintenanceSettings(enabled = true) {
  return useQuery({ queryKey: ['record', 'maintenance-settings'], queryFn: ({ signal }) => bff<MaintenanceSettingsDto>('settings/maintenance', { signal }), enabled, staleTime: 60_000 });
}

/** The SLA policies in force (company targets, else the platform defaults), by rank. */
export function useSlaPolicies(enabled = true) {
  return useQuery({
    queryKey: ['reference', 'sla-policies'],
    queryFn: async ({ signal }) => (await bff<SlaPolicyDto[]>('sla-policies', { signal })).slice().sort((a, b) => a.rank - b.rank),
    enabled,
    staleTime: 60_000,
  });
}

export function usePlannedMaintenance(id: string) {
  return useQuery({ queryKey: ['record', 'planned-maintenance', id], queryFn: ({ signal }) => bff<PlannedMaintenanceDto>(`planned-maintenance/${id}`, { signal }), enabled: id !== '' });
}

export function useMyJobs() {
  return useQuery({ queryKey: ['record', 'my-jobs'], queryFn: ({ signal }) => bff<MyJobsDto>('me/jobs', { signal }), refetchInterval: 120_000 });
}

export function useJob(id: string) {
  return useQuery({ queryKey: ['record', 'job', id], queryFn: ({ signal }) => bff<JobDto>(`me/jobs/${id}`, { signal }), enabled: id !== '' });
}
