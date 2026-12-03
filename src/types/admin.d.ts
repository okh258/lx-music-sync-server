declare namespace LX {
  namespace Admin {
    type UserPatch = Partial<Pick<LX.User, 'password' | 'maxSnapshotNum' | 'list.addMusicLocationType'>>
  }
}
