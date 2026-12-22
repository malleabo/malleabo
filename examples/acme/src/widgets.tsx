// Acme's own components. Nothing in here knows about Malleabo.
import { useEffect, useState } from "react";

function useData<T>(url: string) {
  const [data, setData] = useState<T>();
  useEffect(() => {
    let current = true;
    void fetch(url).then((r) => (r.ok ? r.json() : undefined)).then((d: T) => { if (current) setData(d); });
    return () => { current = false; };
  }, [url]);
  return data;
}

export function Stat({ metric, currency }: { metric: "revenue" | "shipments" | "returns"; currency: string }) {
  const data = useData<{ value: number }>(`/api/stat?metric=${metric}`);
  return <div className="card"><h3>{metric}</h3><b>{metric === "revenue" && currency}{data?.value}</b></div>;
}

export function Invoices({ status }: { status: "all" | "paid" | "overdue" }) {
  const rows = useData<{ no: number; customer: string; total: number }[]>(`/api/invoices?status=${status}`);
  return <div className="card"><h3>Invoices: {status}</h3>{rows?.map((i) => <p key={i.no}>{i.customer} <span>{i.total}</span></p>)}</div>;
}

export function Salaries() {
  const rows = useData<{ name: string; pay: number }[]>("/api/salaries");
  return <div className="card"><h3>Salaries</h3>{rows?.map((s) => <p key={s.name}>{s.name} <span>{s.pay}</span></p>)}</div>;
}
