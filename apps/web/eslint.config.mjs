import nextCoreWebVitals from 'eslint-config-next/core-web-vitals';
import nextTypescript from 'eslint-config-next/typescript';

const config = [
  { ignores: ['.next/**', 'node_modules/**', 'coverage/**'] },
  ...nextCoreWebVitals,
  ...nextTypescript,
  {
    rules: {
      // eslint-config-next 16(eslint-plugin-react-hooks 7)에서 새로 추가된 React Compiler 규칙.
      // 기존 클라이언트 하이드레이션·초기화 effect 들과의 호환을 위해 비활성화한다.
      'react-hooks/set-state-in-effect': 'off',
    },
  },
];

export default config;
