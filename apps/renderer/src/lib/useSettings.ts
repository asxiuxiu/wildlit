import { useMutation, useQuery, useQueryClient } from '@tanstack/react-query';
import type { Settings, SettingsPatch, Typography } from '@inkframe/shared';
import { api } from './api';

const DEFAULT_TYPOGRAPHY: Typography = {
  fontSize: 18,
  lineHeight: 1.8,
  widthChars: 46,
};

export function useSettings() {
  const queryClient = useQueryClient();
  const query = useQuery({
    queryKey: ['settings'],
    queryFn: api.getSettings,
    staleTime: Infinity,
  });

  const mutation = useMutation({
    mutationFn: (patch: SettingsPatch) => api.putSettings(patch),
    onMutate: async (patch) => {
      await queryClient.cancelQueries({ queryKey: ['settings'] });
      const previous = queryClient.getQueryData<Settings>(['settings']);
      if (previous) {
        queryClient.setQueryData<Settings>(['settings'], {
          ...previous,
          theme: patch.theme ?? previous.theme,
          typography: { ...previous.typography, ...(patch.typography ?? {}) },
          ...(patch.appearance || previous.appearance ? { appearance: { density: 'comfortable', reduceMotion: 'system', ...previous.appearance, ...(patch.appearance ?? {}) } } : {}),
          ...(patch.diagnostics !== undefined ? { diagnostics: patch.diagnostics } : {}),
        });
      }
      return { previous };
    },
    onError: (_error, _patch, context) => {
      if (context?.previous) queryClient.setQueryData(['settings'], context.previous);
    },
    onSuccess: (data) => {
      queryClient.setQueryData(['settings'], data);
    },
  });

  const settings: Settings = query.data ?? { typography: DEFAULT_TYPOGRAPHY, theme: 'light' };

  return {
    settings,
    loading: query.isLoading,
    error: query.error,
    update: mutation.mutate,
    updating: mutation.isPending,
  };
}
