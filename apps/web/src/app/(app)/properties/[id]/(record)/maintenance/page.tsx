import { PlannedList } from '@/components/maintenance/planned';
import { WorkOrderList } from '@/components/maintenance/work-orders';

/** X-P4: the property's open and past work orders, and its planned schedules. */
export default async function PropertyMaintenancePage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return (
    <>
      <WorkOrderList propertyId={id} />
      <PlannedList propertyId={id} />
    </>
  );
}
