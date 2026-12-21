using UnrealBuildTool;
using System.Collections.Generic;

public class ProjectFrontlineTarget : TargetRules
{
	public ProjectFrontlineTarget(TargetInfo Target) : base(Target)
	{
		Type = TargetType.Game;
		DefaultBuildSettings = BuildSettingsVersion.V5;
		IncludeOrderVersion = EngineIncludeOrderVersion.Unreal5_4;
		ExtraModuleNames.Add("ProjectFrontline");

		// Mobile-first prototype: keep iteration fast and shader permutations low.
		if (Target.Platform == UnrealTargetPlatform.Android ||
			Target.Platform == UnrealTargetPlatform.IOS)
		{
			bUseChecksInShipping = false;
		}
	}
}
