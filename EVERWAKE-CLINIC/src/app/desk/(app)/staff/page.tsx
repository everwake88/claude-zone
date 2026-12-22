import { NewAccountForm } from "@/components/desk/NewAccountForm";
import { StaffRow } from "@/components/desk/StaffRow";
import { ROLE_NAMES, requireStaff, type Role } from "@/lib/session";
import { staffClient } from "@/lib/supabase/server";

type Person = { id: string; name: string; role: Role; active: boolean; must_change_password: boolean };

export default async function StaffPage() {
  const owner = await requireStaff("owner");
  const db = await staffClient();
  const [{ data: people, error }, { data: free }] = await Promise.all([
    db.from("profiles").select("id, name, role, active, must_change_password").order("created_at").returns<Person[]>(),
    db.from("doctors").select("id, name").is("profile_id", null).eq("active", true).order("name").returns<{ id: string; name: string }[]>(),
  ]);
  if (error) throw new Error(`profiles: ${error.message}`);

  return (
    <>
      <h1 className="text-[26px] font-bold">الحسابات</h1>
      <p className="max-w-prose text-muted">كل واحد في العيادة ليه حساب على قد دوره، وبيشوف اللي يخصه بس.</p>
      <div className="mt-6 grid max-w-6xl items-start gap-x-6 gap-y-8 xl:grid-cols-[1fr_360px]">
        <ul className="overflow-hidden rounded-panel bg-white">
          {people.map((p) => (
            <StaffRow key={p.id} id={p.id} name={p.name} role={ROLE_NAMES[p.role]} active={p.active} fresh={p.must_change_password} self={p.id === owner.id} />
          ))}
        </ul>
        <NewAccountForm doctors={free ?? []} roles={Object.entries(ROLE_NAMES)} />
      </div>
    </>
  );
}
