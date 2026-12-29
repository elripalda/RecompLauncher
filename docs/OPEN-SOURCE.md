# Why We Only List Open Source Projects

RecompLauncher only lists projects whose code is public. This page says why, and what you need to do.

## Recomps exist because people share

Almost every recomp stands on work that somebody else gave away. N64Recomp is open source, and Zelda 64: Recompiled is built with it. XenonRecomp took its idea from N64Recomp, is open source too, and many Xbox 360 recomps use it today. Decompilation projects are years of work by many people, free for everyone to read.

A project that takes from all of this and closes its own code gives nothing back. Nobody can learn from it, fix it, or keep it alive when its developer stops. That goes against what this community is built on, and the more projects close, the worse it gets for everyone.

We make these projects because we love the games, and we share them for free. Open code shows that: anyone can check that a project is its developers' own work, and that no game files are in it.

## Players can see what they run

A recomp is a program that strangers run on their own PC. We scan the files, but a scan can miss things. When the code is public, anyone can look at what the program does.

We don't check the code of every project ourselves, and a listing doesn't mean that we did.

## The code you use may ask for it

Many tools and emulators that recomps are built with have a license with rules for you:

- **GPL**, for example N64ModernRuntime, PS2Recomp, PCSX2, RPCS3 and shadPS4: when you give people a program that contains this code, you also have to give them its source code, your changes included, under the same license. A closed download breaks that license.
- **MIT and BSD**, for example N64Recomp, XenonRecomp and ReXGlue: you may close your code, but you have to keep their copyright and license text with your download.
- **PolyForm Noncommercial**, for example psxrecomp and nesrecomp: no commercial use, and their license terms go along with what you share.

Mistakes here are easy to make, and often nobody means harm. With public code, others can see them and help you fix them. This page is not legal advice: read the license of everything you use.

## Worried that others copy your work?

We understand that, and it does happen. But closing the code doesn't really stop it: a released program can be taken apart without much effort these days. The ones who lose out are mostly your own players.

Our advice: keep working on your own port and don't mind the forks. They won't easily catch up with careful work.

## What we ask

- **Your code is in your public git repo, as normal files.** All the code that builds your program, so that anyone can open it, read it, and see what changed between versions.
- **Files rather than a source zip, please.** In the repo, anyone can open your code and see what changed between versions, and a zip hides that. So we look for the code itself in the repo, not a zip of it, and not only a launcher, some scripts or a README.
- **Keep it up to date.** The code in the repo is the code of the version players download. Code from another public repo is fine when you link to it.
- **Releases built from the repo, please.** Let a CI, for example GitHub Actions, build each release from the code in your repo and upload it, rather than building it on your own PC and uploading a zip by hand. Then anyone can see which code a download was made from. When part of the game's code comes from the player's own copy, the finished game can't be built in public: let the CI build everything else, and let [the setup step](DEVELOPERS.md#prepare-your-own-setup-step) build the rest on the player's PC.
- **A license.** We ask for one, but we don't require it. It may forbid selling your work or sharing changed versions, as long as the licenses of the code you use allow that.
- **No game files.** Leave the game's own files out of your repo and your download.

## Not public yet?

Push the code to your git repo and tell us, and we'll look at your listing again. If you want to keep your code closed, that is your choice, but we can't list the project. If you open it later, we'll gladly take another look.
