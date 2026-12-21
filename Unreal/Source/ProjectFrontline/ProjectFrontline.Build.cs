using UnrealBuildTool;

public class ProjectFrontline : ModuleRules
{
	public ProjectFrontline(ReadOnlyTargetRules Target) : base(Target)
	{
		PCHUsage = PCHUsageMode.UseExplicitOrSharedPCHs;

		PublicDependencyModuleNames.AddRange(new string[]
		{
			"Core",
			"CoreUObject",
			"Engine",
			"InputCore",
			"EnhancedInput",
			"AIModule",
			"GameplayTasks",
			"NavigationSystem",
			"NetCore",
			"UMG",
			"Slate",
			"SlateCore",
			"DeveloperSettings",
			"Niagara"
		});

		PrivateDependencyModuleNames.AddRange(new string[]
		{
			"PhysicsCore",
			"RenderCore"
		});

		PublicIncludePaths.Add(ModuleDirectory);
	}
}
