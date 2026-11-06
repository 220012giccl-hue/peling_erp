import React from 'react';
import { useAuth } from '../../context/AuthContext';
import { Page, Notice } from '../../components/ui';

// Shown when the user has no screen of their own yet (e.g. a new role with few rights).
const Welcome = () => {
  const { user, access } = useAuth();
  return (
    <Page title={`Welcome, ${user?.name || ''}`} subtitle="Pick a screen from the menu.">
      {!access.permissions.length && <Notice type="info">Your account has no rights in this warehouse yet. Ask your admin or warehouse head.</Notice>}
    </Page>
  );
};

export default Welcome;
