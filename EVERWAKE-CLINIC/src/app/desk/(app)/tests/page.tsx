import { Catalogue, type Test } from "@/components/lab/Catalogue";
import { requireStaff } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

export const metadata = { title: "التحاليل" };

export default async function TestsPage() {
  const { role } = await requireStaff();
  const edits = role === "owner" || role === "lab_doctor";
  let query = (await staffClient()).from("lab_tests").select("id, name, code, price, prep_instructions, turnaround_hours, sensitive, active, fields")
    .order("active", { ascending: false }).order("name");
  if (!edits) query = query.eq("active", true);
  const { data, error } = await query.returns<Test[]>();
  if (error) throw new Error(`lab_tests: ${error.message}`);
  return <Catalogue tests={data} edits={edits} />;
}
