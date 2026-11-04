import TopBar from "@/components/TopBar";

export default function AppShell({ children }: { children: React.ReactNode }) {
  return (
    <div className="flex min-h-full flex-1 flex-col">
      <TopBar />
      <main className="flex min-h-full flex-1 flex-col">{children}</main>
    </div>
  );
}
