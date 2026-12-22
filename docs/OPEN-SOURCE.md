# Why We Only List Open Source Projects

RecompLauncher only lists projects whose code is public. This page says why, and what you need to do.

## Recomps exist because people share

Most recomps stand on work that somebody else gave away. N64Recomp is open source, and Zelda 64:
Recompiled is built with it. XenonRecomp was inspired by N64Recomp and is open source too, and
Unleashed Recompiled is built with it. ReXGlue, for Xbox 360 games, builds on XenonRecomp and on the
Xenia emulator. Many decompilation projects are years of work by many people, free for everyone to
read.

A project that takes from all of this and closes its own code gives nothing back. Nobody can learn
from it, fix it, or keep it alive when its developer stops. That goes against what this community is
built on.

## Players can see what they run

A recomp is a program that strangers run on their own PC. We scan the files, but a scan can miss
things. When the code is public, anyone can look at what the program does.

We don't check the code of every project ourselves, and a listing doesn't mean that we did.

## The code you use may ask for it

The tools and emulators a recomp takes code from have a license, often with rules for you:

- **GPL**, for example N64ModernRuntime, PS2Recomp, PCSX2, RPCS3 and shadPS4: when you give people a
  program that contains this code, you also have to give them the source code of the whole program,
  your changes included, under the same license. A closed download breaks that license.
- **MIT and BSD**, for example N64Recomp, XenonRecomp and ReXGlue: you may close your code, but you
  have to keep their copyright and license text with your download.
- **PolyForm Noncommercial**, for example psxrecomp and nesrecomp: no commercial use, and their
  license terms, or a link to them, go along with what you share.

Mistakes here are easy to make, and often nobody means harm. With public code, others can see them
and help you fix them. This page is not legal advice: read the license of everything you use.

## What we ask

- **Your code is in your public git repo, as normal files.** All the code that builds your program,
  so that anyone can open it, read it, and see what changed between versions.
- **A source zip is not enough.** That goes for a zip in the release and for a zip put in the repo. A
  repo with only a launcher, some scripts or a README doesn't count either.
- **Keep it up to date.** The code in the repo is the code of the version players download. Code from
  another public repo is fine when you link to it.
- **A license.** We ask for one, but we don't require it. It may forbid selling your work or sharing
  changed versions, as long as the licenses of the code you use allow that.
- **No game files.** Leave the game's own files out of your repo and your download.

## Not public yet?

Push the code to your git repo and tell us. We'll look at your listing again. If you want to keep your
code closed, that is your choice, but we can't list the project.
