import { CalendarDays, CalendarRange, ListChecks, Settings, Users } from "lucide-react";
import { NavLink, Outlet } from "react-router";
import type { Route } from "./+types/circle";
import { Brand } from "../components/common";
import { membership } from "../lib/access.server";

export async function loader({ context, params }: Route.LoaderArgs) {
  return (await membership(context, params.circleId)).circle;
}

export default function Circle({ loaderData: circle }: Route.ComponentProps) {
  const base = `/c/${circle.id}`;
  const items = [
    [base, "カレンダー", CalendarDays], [`${base}/events`, "イベント", CalendarRange],
    [`${base}/polls`, "日程調整", ListChecks],
    ...(circle.role === "member" ? [] : [[`${base}/members`, "メンバー", Users] as const]),
    [`${base}/settings`, "設定", Settings],
  ] as const;
  return <div className="workspace">
    <aside className="sidebar">
      <div className="sidebar-header"><Brand />{circle.name !== "ShibaLab" && <p>{circle.name}</p>}</div>
      <nav aria-label="メインナビゲーション">
        {items.map(([to, label, Icon]) => <NavLink key={to} end={to === base} to={to}>
          <Icon size={19} aria-hidden="true" /><span>{label}</span></NavLink>)}
      </nav>
      <div className="member-profile"><span className="avatar" aria-hidden="true">{Array.from(circle.display_name)[0]}</span><span>{circle.display_name}</span></div>
    </aside>
    <main id="main" className="workspace-main"><Outlet /></main>
  </div>;
}
