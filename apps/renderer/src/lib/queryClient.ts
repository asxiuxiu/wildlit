import { QueryClient } from '@tanstack/react-query';

export const queryClient = new QueryClient({
  defaultOptions: {
    queries: {
      retry: 1,
      refetchOnWindowFocus: false,
      staleTime: 5000,
    },
  },
});

// 桌面启动后对话会立刻读取模型。进入其他页面时重新核对，避免沿用刚配置前的空值。
queryClient.setQueryDefaults(['default-model'], { staleTime:0 });
queryClient.setQueryDefaults(['sources'], { staleTime:0 });
