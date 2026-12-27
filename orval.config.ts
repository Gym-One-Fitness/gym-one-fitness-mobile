import { defineConfig } from 'orval';

export default defineConfig({
  gymOne: {
    input: './openapi.json',
    output: {
      target: 'src/api/generated/gymOne.ts',
      client: 'react-query',
      httpClient: 'fetch',
      mode: 'single',
      override: {
        mutator: {
          path: './src/api/http.ts',
          name: 'apiFetch',
        },
        query: {
          queryKey: {
            path: './src/api/accountQueryScope.ts',
            name: 'scopedAccountQueryKey',
          },
        },
      },
    },
  },
});
