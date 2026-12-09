import { LandlordProperty } from '@/components/portal/landlord';

export default async function LandlordPropertyPage({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <LandlordProperty id={id} />;
}
