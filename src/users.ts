import { createUsersClient } from '@nathangawith/users/client';
import { localSignIn } from '@nathangawith/users-local/client';

// Who is signed in, on all of nathangawith.com. The pretend sign-in is only in local copies: a build without LOCAL_SIGN_IN=1
// leaves its code out, for which this condition has to stay as it is
export const users = createUsersClient({
  config: import.meta.env.VITE_USERS_CONFIG,
  local: import.meta.env.VITE_LOCAL_SIGN_IN === '1' ? localSignIn : undefined,
});
