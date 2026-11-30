/// <reference types="vite/client" />

interface Window {
  Telegram?: {
    WebApp?: {
      initData: string;
      ready(): void;
      expand(): void;
      openInvoice(url: string, callback?: (status: "paid" | "cancelled" | "failed" | "pending") => void): void;
      colorScheme?: "light" | "dark";
    };
  };
}
